"""Phase 2 — Yemen & GCC Tax Rules Engine (VAT, GST, Exemptions & Withholding Tax).

Enforces deterministic integer USD-cent ROUND_HALF_UP tax calculation, effective-dated rate
resolution, and statutory tax return aggregation backed by `tax_ledger_entries`.
"""

from __future__ import annotations

import uuid
import base64
import hashlib
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils
from cryptography.x509.oid import NameOID
from sqlalchemy import and_, desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api_python.accounting_service import AccountingError
from apps.api_python.models import TaxCode, TaxLedgerEntry, TaxRate


# ==============================================================================
# ZATCA Phase 2 Pure-Python UBL 2.1, TLV QR (Tags 1-9) & ECDSA secp256k1 Chain
# ==============================================================================

ZATCA_GENESIS_HASH = (
    "NWZlMWMwMmRhMjA3ZjBhMmQ1MTUzYTM4MGQ2NTY1M2MwODFjMzg4OTdhNzg2N2VlYzA4OWI5Mjc4NjVkZDJjNA=="
)
UN_NGO_EXEMPT_TENANT_TYPES: frozenset[str] = frozenset(
    {"UN_NGO_HUMANITARIAN", "NGO_HUMANITARIAN", "UN_NGO", "NGO"}
)
ZATCA_VAT_PATTERN = re.compile(r"^3\d{13}3$")

_SANDBOX_ZATCA_PRIVATE_KEY_PEM: str | None = None
_SANDBOX_ZATCA_CERT_PEM: str | None = None
_ZATCA_CHAIN_BY_TENANT: dict[str, list[dict[str, Any]]] = {}


def is_un_ngo_tax_exempt_tenant(tenant_type: str | None) -> bool:
    """Return True when tenant belongs to the strictly 0% tax-exempt UN/NGO humanitarian class."""
    if not tenant_type:
        return False
    return str(tenant_type).strip().upper() in UN_NGO_EXEMPT_TENANT_TYPES


def enforce_un_ngo_zero_tax_lock(
    tenant_type: str | None,
    *,
    vat_rate_bps: int,
    vat_amount_cents: int = 0,
) -> tuple[int, int]:
    """Fail-closed lock ensuring UN_NGO_HUMANITARIAN tenants remain strictly 0% VAT/tax-exempt."""
    if is_un_ngo_tax_exempt_tenant(tenant_type):
        if int(vat_rate_bps) != 0 or int(vat_amount_cents) != 0:
            raise AccountingError(
                "UN_NGO_HUMANITARIAN tenants are strictly locked to 0% VAT/tax-exempt status."
            )
        return 0, 0
    return int(vat_rate_bps), int(vat_amount_cents)


def encode_zatca_tlv_tag(tag: int, value: str | bytes) -> bytes:
    """Encode a single ZATCA TLV tag with ASN.1 length prefixes (<128, 0x81, 0x82)."""
    if not (0 <= tag <= 255):
        raise AccountingError(f"Invalid ZATCA TLV tag number: {tag}")
    val_bytes = value.encode("utf-8") if isinstance(value, str) else bytes(value)
    length = len(val_bytes)
    if length < 128:
        len_bytes = bytes([length])
    elif length < 256:
        len_bytes = bytes([0x81, length])
    elif length < 65536:
        len_bytes = bytes([0x82, (length >> 8) & 0xFF, length & 0xFF])
    else:
        raise AccountingError(f"ZATCA TLV tag {tag} payload too large ({length} bytes).")
    return bytes([tag]) + len_bytes + val_bytes


def decode_zatca_tlv_base64(qr_b64: str) -> dict[int, bytes]:
    """Decode a ZATCA Phase 1/2 Base64 TLV QR payload into `{tag: raw_bytes}`."""
    if not qr_b64 or not isinstance(qr_b64, str):
        raise AccountingError("Empty ZATCA QR Base64 payload.")
    try:
        data = base64.b64decode(qr_b64.strip(), validate=True)
    except Exception as exc:
        raise AccountingError(f"Invalid ZATCA QR Base64 encoding: {exc}") from exc

    result: dict[int, bytes] = {}
    idx = 0
    total = len(data)
    while idx < total:
        tag = data[idx]
        idx += 1
        if idx >= total:
            raise AccountingError(f"Truncated ZATCA TLV payload at tag {tag}.")
        length_byte = data[idx]
        idx += 1
        if length_byte < 128:
            length = length_byte
        elif length_byte == 0x81:
            if idx >= total:
                raise AccountingError(f"Truncated 0x81 length for TLV tag {tag}.")
            length = data[idx]
            idx += 1
        elif length_byte == 0x82:
            if idx + 1 >= total:
                raise AccountingError(f"Truncated 0x82 length for TLV tag {tag}.")
            length = (data[idx] << 8) | data[idx + 1]
            idx += 2
        else:
            raise AccountingError(f"Unsupported TLV length byte 0x{length_byte:02x} for tag {tag}.")
        if idx + length > total:
            raise AccountingError(f"Truncated TLV value for tag {tag}.")
        result[tag] = data[idx : idx + length]
        idx += length
    return result


def generate_secp256k1_keypair() -> tuple[ec.EllipticCurvePrivateKey, str, str]:
    """Generate an ECDSA secp256k1 keypair returning `(key_obj, private_pem, public_pem)`."""
    private_key = ec.generate_private_key(ec.SECP256K1())
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    public_pem = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    return private_key, private_pem, public_pem


def get_or_create_sandbox_zatca_credentials() -> tuple[str, str]:
    """Generate and cache an in-memory SECP256K1 keypair + self-signed cert for sandbox/simulation only."""
    global _SANDBOX_ZATCA_PRIVATE_KEY_PEM, _SANDBOX_ZATCA_CERT_PEM
    if _SANDBOX_ZATCA_PRIVATE_KEY_PEM and _SANDBOX_ZATCA_CERT_PEM:
        return _SANDBOX_ZATCA_PRIVATE_KEY_PEM, _SANDBOX_ZATCA_CERT_PEM

    priv_key, priv_pem, _ = generate_secp256k1_keypair()
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COUNTRY_NAME, "SA"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Trucker-YE ZATCA Sandbox"),
            x509.NameAttribute(NameOID.COMMON_NAME, "TRUCKER-ZATCA-SANDBOX-ONLY"),
        ]
    )
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(priv_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + timedelta(days=365))
        .sign(priv_key, hashes.SHA256())
    )
    cert_pem = cert.public_bytes(serialization.Encoding.PEM).decode("utf-8")
    _SANDBOX_ZATCA_PRIVATE_KEY_PEM = priv_pem
    _SANDBOX_ZATCA_CERT_PEM = cert_pem
    return priv_pem, cert_pem


def sign_invoice_hash_ecdsa_p1363(private_key_pem: str, digest_bytes: bytes) -> tuple[str, bytes]:
    """Sign a 32-byte SHA-256 digest with ECDSA secp256k1, returning `(sig_b64, raw_64_byte_r_s)`."""
    loaded = serialization.load_pem_private_key(private_key_pem.encode("utf-8"), password=None)
    if not isinstance(loaded, ec.EllipticCurvePrivateKey):
        raise AccountingError("ZATCA signing key must be an ECDSA private key.")
    digest = bytes(digest_bytes)
    if len(digest) != 32:
        digest = hashlib.sha256(digest).digest()
    der_sig = loaded.sign(digest, ec.ECDSA(utils.Prehashed(hashes.SHA256())))
    r, s = utils.decode_dss_signature(der_sig)
    raw_p1363 = r.to_bytes(32, byteorder="big") + s.to_bytes(32, byteorder="big")
    return base64.b64encode(raw_p1363).decode("utf-8"), raw_p1363


def verify_invoice_hash_ecdsa_p1363(
    public_key_bytes: bytes,
    digest_bytes: bytes,
    sig_raw: bytes,
) -> bool:
    """Verify a 64-byte IEEE P1363 ECDSA secp256k1 signature over a 32-byte SHA-256 digest."""
    try:
        if len(sig_raw) != 64 or len(digest_bytes) != 32:
            return False
        pub_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256K1(), bytes(public_key_bytes))
        r = int.from_bytes(sig_raw[:32], byteorder="big")
        s = int.from_bytes(sig_raw[32:], byteorder="big")
        der_sig = utils.encode_dss_signature(r, s)
        pub_key.verify(der_sig, bytes(digest_bytes), ec.ECDSA(utils.Prehashed(hashes.SHA256())))
        return True
    except Exception:
        return False


def _strip_xml_local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def canonicalize_ubl_xml_pure_python(xml_str: str) -> bytes:
    """Canonicalize UBL 2.1 XML via Python stdlib (no lxml required), stripping signature extensions."""
    root = ET.fromstring(xml_str.encode("utf-8") if isinstance(xml_str, str) else xml_str)
    excluded_tags = {"UBLExtensions", "SignatureInformation", "Signature"}

    def _prune(elem: ET.Element) -> None:
        for child in list(elem):
            if _strip_xml_local_name(child.tag) in excluded_tags:
                elem.remove(child)
            else:
                _prune(child)

    _prune(root)
    raw_xml = ET.tostring(root, encoding="unicode")
    canonical_str = ET.canonicalize(raw_xml, strip_text=False)
    return canonical_str.encode("utf-8")


def compute_ubl_invoice_hash(xml_str: str) -> tuple[bytes, str, str]:
    """Compute SHA-256 over canonical UBL 2.1 XML returning `(raw_bytes, hex_digest, base64_digest)`."""
    canonical_bytes = canonicalize_ubl_xml_pure_python(xml_str)
    digest = hashlib.sha256(canonical_bytes).digest()
    return digest, digest.hex(), base64.b64encode(digest).decode("utf-8")


def _format_cents_2dp(cents: int) -> str:
    return f"{(Decimal(cents) / Decimal(100)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"


def _format_bps_pct(bps: int) -> str:
    return f"{(Decimal(bps) / Decimal(100)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"


def _build_ubl21_core_sections(
    *,
    invoice_number: str,
    invoice_uuid: str,
    issue_date_str: str,
    issue_time_str: str,
    document_type_code: str,
    is_b2b: bool,
    currency_code: str,
    icv: int,
    previous_invoice_hash: str,
    seller_name: str,
    seller_vat: str,
    buyer_name: str,
    buyer_vat: str,
    subtotal_cents: int,
    vat_cents: int,
    total_cents: int,
    vat_rate_bps: int,
    line_description: str,
    is_un_ngo_exempt: bool,
    billing_reference_id: str | None = None,
    billing_reference_uuid: str | None = None,
    instruction_note: str | None = None,
) -> str:
    doc_code = str(document_type_code or "388").strip()
    subtype_code = "0100000" if is_b2b else "0200000"
    cur = xml_escape(str(currency_code or "SAR").strip().upper())
    safe_inv = xml_escape(str(invoice_number))
    safe_uuid = xml_escape(str(invoice_uuid))
    safe_pih = xml_escape(str(previous_invoice_hash))
    safe_seller = xml_escape(str(seller_name))
    safe_seller_vat = xml_escape(str(seller_vat))
    safe_buyer = xml_escape(str(buyer_name))
    safe_buyer_vat = xml_escape(str(buyer_vat))
    safe_line = xml_escape(str(line_description or "Freight & Logistics Services"))

    sub_str = _format_cents_2dp(subtotal_cents)
    vat_str = _format_cents_2dp(vat_cents)
    tot_str = _format_cents_2dp(total_cents)
    pct_str = "0.00" if is_un_ngo_exempt or vat_rate_bps == 0 else _format_bps_pct(vat_rate_bps)

    if is_un_ngo_exempt:
        tax_cat_id = "E"
        exemption_xml = (
            "                <cbc:TaxExemptionReasonCode>VATEX-SA-29</cbc:TaxExemptionReasonCode>\n"
            "                <cbc:TaxExemptionReason>UN_NGO_HUMANITARIAN 0% Tax-Exempt Lock</cbc:TaxExemptionReason>\n"
        )
    elif vat_rate_bps == 0:
        tax_cat_id = "Z"
        exemption_xml = (
            "                <cbc:TaxExemptionReasonCode>VATEX-SA-34-1</cbc:TaxExemptionReasonCode>\n"
            "                <cbc:TaxExemptionReason>Zero-rated international freight transport</cbc:TaxExemptionReason>\n"
        )
    else:
        tax_cat_id = "S"
        exemption_xml = ""

    billing_ref_xml = ""
    if doc_code in {"381", "383"} or billing_reference_id:
        ref_id = xml_escape(str(billing_reference_id or invoice_number).strip())
        ref_uuid_tag = (
            f"            <cbc:UUID>{xml_escape(str(billing_reference_uuid).strip())}</cbc:UUID>\n"
            if billing_reference_uuid
            else ""
        )
        billing_ref_xml = (
            "    <cac:BillingReference>\n"
            "        <cac:InvoiceDocumentReference>\n"
            f"            <cbc:ID>{ref_id}</cbc:ID>\n"
            f"{ref_uuid_tag}"
            "        </cac:InvoiceDocumentReference>\n"
            "    </cac:BillingReference>\n"
        )

    payment_means_xml = ""
    if doc_code in {"381", "383"} or instruction_note:
        note = xml_escape(str(instruction_note or "Adjustment / Credit or Debit Note").strip())
        payment_means_xml = (
            "    <cac:PaymentMeans>\n"
            "        <cbc:PaymentMeansCode>10</cbc:PaymentMeansCode>\n"
            f"        <cbc:InstructionNote>{note}</cbc:InstructionNote>\n"
            "    </cac:PaymentMeans>\n"
        )

    return (
        f"    <cbc:ProfileID>reporting:1.0</cbc:ProfileID>\n"
        f"    <cbc:ID>{safe_inv}</cbc:ID>\n"
        f"    <cbc:UUID>{safe_uuid}</cbc:UUID>\n"
        f"    <cbc:IssueDate>{issue_date_str}</cbc:IssueDate>\n"
        f"    <cbc:IssueTime>{issue_time_str}</cbc:IssueTime>\n"
        f"    <cbc:InvoiceTypeCode name=\"{subtype_code}\">{doc_code}</cbc:InvoiceTypeCode>\n"
        f"    <cbc:DocumentCurrencyCode>{cur}</cbc:DocumentCurrencyCode>\n"
        f"    <cbc:TaxCurrencyCode>{cur}</cbc:TaxCurrencyCode>\n"
        f"{billing_ref_xml}"
        f"    <cac:AdditionalDocumentReference>\n"
        f"        <cbc:ID>ICV</cbc:ID>\n"
        f"        <cbc:UUID>{int(icv)}</cbc:UUID>\n"
        f"    </cac:AdditionalDocumentReference>\n"
        f"    <cac:AdditionalDocumentReference>\n"
        f"        <cbc:ID>PIH</cbc:ID>\n"
        f"        <cac:Attachment>\n"
        f"            <cac:ExternalReference>\n"
        f"                <cbc:URI>{safe_pih}</cbc:URI>\n"
        f"            </cac:ExternalReference>\n"
        f"        </cac:Attachment>\n"
        f"    </cac:AdditionalDocumentReference>\n"
        f"    <cac:AccountingSupplierParty>\n"
        f"        <cac:Party>\n"
        f"            <cac:PartyIdentification>\n"
        f"                <cbc:ID schemeID=\"CRN\">{safe_seller_vat[:10]}</cbc:ID>\n"
        f"            </cac:PartyIdentification>\n"
        f"            <cac:PartyLegalEntity>\n"
        f"                <cbc:RegistrationName>{safe_seller}</cbc:RegistrationName>\n"
        f"            </cac:PartyLegalEntity>\n"
        f"            <cac:PartyTaxScheme>\n"
        f"                <cbc:CompanyID>{safe_seller_vat}</cbc:CompanyID>\n"
        f"                <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>\n"
        f"            </cac:PartyTaxScheme>\n"
        f"        </cac:Party>\n"
        f"    </cac:AccountingSupplierParty>\n"
        f"    <cac:AccountingCustomerParty>\n"
        f"        <cac:Party>\n"
        f"            <cac:PartyIdentification>\n"
        f"                <cbc:ID schemeID=\"NAT\">{safe_buyer_vat[:10]}</cbc:ID>\n"
        f"            </cac:PartyIdentification>\n"
        f"            <cac:PartyLegalEntity>\n"
        f"                <cbc:RegistrationName>{safe_buyer}</cbc:RegistrationName>\n"
        f"            </cac:PartyLegalEntity>\n"
        f"            <cac:PartyTaxScheme>\n"
        f"                <cbc:CompanyID>{safe_buyer_vat}</cbc:CompanyID>\n"
        f"                <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>\n"
        f"            </cac:PartyTaxScheme>\n"
        f"        </cac:Party>\n"
        f"    </cac:AccountingCustomerParty>\n"
        f"{payment_means_xml}"
        f"    <cac:TaxTotal>\n"
        f"        <cbc:TaxAmount currencyID=\"{cur}\">{vat_str}</cbc:TaxAmount>\n"
        f"        <cac:TaxSubtotal>\n"
        f"            <cbc:TaxableAmount currencyID=\"{cur}\">{sub_str}</cbc:TaxableAmount>\n"
        f"            <cbc:TaxAmount currencyID=\"{cur}\">{vat_str}</cbc:TaxAmount>\n"
        f"            <cac:TaxCategory>\n"
        f"                <cbc:ID>{tax_cat_id}</cbc:ID>\n"
        f"                <cbc:Percent>{pct_str}</cbc:Percent>\n"
        f"{exemption_xml}"
        f"                <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>\n"
        f"            </cac:TaxCategory>\n"
        f"        </cac:TaxSubtotal>\n"
        f"    </cac:TaxTotal>\n"
        f"    <cac:LegalMonetaryTotal>\n"
        f"        <cbc:LineExtensionAmount currencyID=\"{cur}\">{sub_str}</cbc:LineExtensionAmount>\n"
        f"        <cbc:TaxExclusiveAmount currencyID=\"{cur}\">{sub_str}</cbc:TaxExclusiveAmount>\n"
        f"        <cbc:TaxInclusiveAmount currencyID=\"{cur}\">{tot_str}</cbc:TaxInclusiveAmount>\n"
        f"        <cbc:AllowanceTotalAmount currencyID=\"{cur}\">0.00</cbc:AllowanceTotalAmount>\n"
        f"        <cbc:PrepaidAmount currencyID=\"{cur}\">0.00</cbc:PrepaidAmount>\n"
        f"        <cbc:PayableAmount currencyID=\"{cur}\">{tot_str}</cbc:PayableAmount>\n"
        f"    </cac:LegalMonetaryTotal>\n"
        f"    <cac:InvoiceLine>\n"
        f"        <cbc:ID>1</cbc:ID>\n"
        f"        <cbc:InvoicedQuantity unitCode=\"PCE\">1.0000</cbc:InvoicedQuantity>\n"
        f"        <cbc:LineExtensionAmount currencyID=\"{cur}\">{sub_str}</cbc:LineExtensionAmount>\n"
        f"        <cac:TaxTotal>\n"
        f"            <cbc:TaxAmount currencyID=\"{cur}\">{vat_str}</cbc:TaxAmount>\n"
        f"            <cbc:RoundingAmount currencyID=\"{cur}\">{tot_str}</cbc:RoundingAmount>\n"
        f"        </cac:TaxTotal>\n"
        f"        <cac:Item>\n"
        f"            <cbc:Name>{safe_line}</cbc:Name>\n"
        f"            <cac:ClassifiedTaxCategory>\n"
        f"                <cbc:ID>{tax_cat_id}</cbc:ID>\n"
        f"                <cbc:Percent>{pct_str}</cbc:Percent>\n"
        f"                <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>\n"
        f"            </cac:ClassifiedTaxCategory>\n"
        f"        </cac:Item>\n"
        f"        <cac:Price>\n"
        f"            <cbc:PriceAmount currencyID=\"{cur}\">{sub_str}</cbc:PriceAmount>\n"
        f"        </cac:Price>\n"
        f"    </cac:InvoiceLine>\n"
    )


def build_canonical_ubl21_xml(**kwargs: Any) -> str:
    """Build unsigned canonical UBL 2.1 XML for SHA-256 hashing."""
    body = _build_ubl21_core_sections(**kwargs)
    return (
        '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" '
        'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" '
        'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">\n'
        f"{body}</Invoice>"
    )


def build_signed_ubl21_xml(
    *,
    signature_value_b64: str,
    certificate_b64: str,
    **kwargs: Any,
) -> str:
    """Build complete UBL 2.1 XML containing enveloped XAdES signature and X.509 CSID."""
    body = _build_ubl21_core_sections(**kwargs)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" '
        'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" '
        'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" '
        'xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">\n'
        "    <ext:UBLExtensions>\n"
        "        <ext:UBLExtension>\n"
        "            <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>\n"
        "            <ext:ExtensionContent>\n"
        '                <sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2">\n'
        '                    <sac:SignatureInformation xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2">\n'
        "                        <cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>\n"
        '                        <sbc:ReferencedSignatureID xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>\n'
        '                        <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Id="signature">\n'
        "                            <ds:SignedInfo>\n"
        '                                <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>\n'
        '                                <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"/>\n'
        "                            </ds:SignedInfo>\n"
        f"                            <ds:SignatureValue>{xml_escape(signature_value_b64)}</ds:SignatureValue>\n"
        "                            <ds:KeyInfo>\n"
        "                                <ds:X509Data>\n"
        f"                                    <ds:X509Certificate>{xml_escape(certificate_b64)}</ds:X509Certificate>\n"
        "                                </ds:X509Data>\n"
        "                            </ds:KeyInfo>\n"
        "                        </ds:Signature>\n"
        "                    </sac:SignatureInformation>\n"
        "                </sig:UBLDocumentSignatures>\n"
        "            </ext:ExtensionContent>\n"
        "        </ext:UBLExtension>\n"
        "    </ext:UBLExtensions>\n"
        f"{body}</Invoice>"
    )


def generate_zatca_phase2_qr_base64(
    *,
    seller_name: str,
    vat_number: str,
    timestamp_iso: str,
    total_amount_str: str,
    vat_amount_str: str,
    invoice_hash_bytes: bytes,
    ecdsa_signature_raw: bytes,
    public_key_bytes: bytes,
    certificate_signature_bytes: bytes,
) -> str:
    """Build a ZATCA Phase 2 compliant 9-tag TLV Base64 QR code."""
    tlv = bytearray()
    tlv.extend(encode_zatca_tlv_tag(1, seller_name))
    tlv.extend(encode_zatca_tlv_tag(2, vat_number))
    tlv.extend(encode_zatca_tlv_tag(3, timestamp_iso))
    tlv.extend(encode_zatca_tlv_tag(4, total_amount_str))
    tlv.extend(encode_zatca_tlv_tag(5, vat_amount_str))
    tlv.extend(encode_zatca_tlv_tag(6, invoice_hash_bytes))
    tlv.extend(encode_zatca_tlv_tag(7, ecdsa_signature_raw))
    tlv.extend(encode_zatca_tlv_tag(8, public_key_bytes))
    tlv.extend(encode_zatca_tlv_tag(9, certificate_signature_bytes))
    return base64.b64encode(tlv).decode("utf-8")


def verify_zatca_phase2_qr_base64(qr_b64: str) -> dict[str, Any]:
    """Decode and cryptographically verify a ZATCA Phase 2 TLV Base64 QR payload."""
    tags = decode_zatca_tlv_base64(qr_b64)
    present = sorted(tags.keys())
    required_phase2 = {1, 2, 3, 4, 5, 6, 7}
    has_required = required_phase2.issubset(tags.keys())
    phase = 2 if has_required else (1 if {1, 2, 3, 4, 5}.issubset(tags.keys()) else 0)

    ecdsa_valid = False
    if 6 in tags and 7 in tags and 8 in tags:
        ecdsa_valid = verify_invoice_hash_ecdsa_p1363(tags[8], tags[6], tags[7])

    vat_amount = tags.get(5, b"").decode("utf-8", errors="replace")
    is_zero_vat = vat_amount in {"0.00", "0", "0.0"}

    return {
        "valid": bool(has_required and (8 in tags) and ecdsa_valid),
        "phase": phase,
        "seller_name": tags.get(1, b"").decode("utf-8", errors="replace"),
        "vat_number": tags.get(2, b"").decode("utf-8", errors="replace"),
        "timestamp": tags.get(3, b"").decode("utf-8", errors="replace"),
        "total_amount": tags.get(4, b"").decode("utf-8", errors="replace"),
        "vat_amount": vat_amount,
        "invoice_hash_hex": tags[6].hex() if 6 in tags else "",
        "ecdsa_signature_valid": ecdsa_valid,
        "tags_present": present,
        "is_zero_vat": is_zero_vat,
    }


def calculate_line_tax_cents(base_cents: int, rate_bps: int) -> int:
    """Deterministic integer-cent tax calculation using ROUND_HALF_UP (matches TypeScript parity)."""
    if base_cents < 0:
        raise AccountingError("Taxable base_cents cannot be negative.")
    if not (0 <= rate_bps <= 5000):
        raise AccountingError("Tax rate_bps must be between 0 and 5000 (50%).")
    if base_cents == 0 or rate_bps == 0:
        return 0
    exact = (Decimal(base_cents) * Decimal(rate_bps)) / Decimal(10_000)
    return int(exact.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


class TaxEngineService:
    """Async Yemen/GCC VAT & WHT configuration, lookup, ledgering, and reporting service."""

    @staticmethod
    async def resolve_effective_tax_rate(
        session: AsyncSession,
        *,
        tax_code_str: str,
        as_of_date: date,
        tenant_id: uuid.UUID | None = None,
    ) -> tuple[TaxCode, int]:
        """Resolve an active TaxCode and its effective rate_bps for `as_of_date`."""
        code_norm = tax_code_str.strip().upper()
        tc: TaxCode | None = None
        if tenant_id is not None:
            tc = await session.scalar(
                select(TaxCode).where(
                    TaxCode.tenant_id == tenant_id,
                    TaxCode.code == code_norm,
                    TaxCode.is_active.is_(True),
                )
            )
        if tc is None:
            tc = await session.scalar(
                select(TaxCode).where(
                    TaxCode.tenant_id.is_(None),
                    TaxCode.code == code_norm,
                    TaxCode.is_active.is_(True),
                )
            )
        if tc is None:
            raise AccountingError(f"Active tax code '{code_norm}' not found.")

        rate = await session.scalar(
            select(TaxRate)
            .where(
                TaxRate.tax_code_id == tc.id,
                TaxRate.effective_from <= as_of_date,
                or_(TaxRate.effective_to.is_(None), TaxRate.effective_to >= as_of_date),
            )
            .order_by(desc(TaxRate.effective_from))
            .limit(1)
        )
        if rate is None:
            raise AccountingError(
                f"No effective tax rate configured for '{code_norm}' on {as_of_date.isoformat()}."
            )
        return tc, int(rate.rate_bps)

    @staticmethod
    async def create_tax_code_with_rate(
        session: AsyncSession,
        *,
        code: str,
        name_en: str,
        name_ar: str,
        tax_type: str,
        country_iso2: str,
        gl_account_code: str,
        rate_bps: int,
        effective_from: date,
        effective_to: date | None = None,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Create a new tax code or add a new effective-dated rate tier to an existing code."""
        code_norm = code.strip().upper()
        existing = await session.scalar(
            select(TaxCode).where(
                TaxCode.code == code_norm,
                TaxCode.tenant_id == tenant_id if tenant_id else TaxCode.tenant_id.is_(None),
            )
        )
        if existing is None:
            existing = TaxCode(
                tenant_id=tenant_id,
                code=code_norm,
                name_en=name_en.strip(),
                name_ar=name_ar.strip(),
                tax_type=tax_type.strip().upper(),
                country_iso2=country_iso2.strip().upper(),
                gl_account_code=gl_account_code.strip(),
                is_active=True,
            )
            session.add(existing)
            await session.flush()

        rate = TaxRate(
            tax_code_id=existing.id,
            rate_bps=rate_bps,
            effective_from=effective_from,
            effective_to=effective_to,
        )
        session.add(rate)
        await session.flush()
        return {
            "tax_code_id": str(existing.id),
            "code": existing.code,
            "tax_type": existing.tax_type,
            "country_iso2": existing.country_iso2,
            "gl_account_code": existing.gl_account_code,
            "rate_id": str(rate.id),
            "rate_bps": rate.rate_bps,
            "effective_from": rate.effective_from.isoformat(),
            "effective_to": rate.effective_to.isoformat() if rate.effective_to else None,
        }

    @staticmethod
    async def record_tax_ledger_entry(
        session: AsyncSession,
        *,
        tenant_id: uuid.UUID | None,
        tax_code: TaxCode,
        journal_entry_id: uuid.UUID,
        source_type: str,
        source_id: uuid.UUID,
        taxable_base_cents: int,
        tax_amount_cents: int,
        tax_date: date,
    ) -> TaxLedgerEntry:
        """Persist an immutable statutory tax ledger entry linked to a posted journal."""
        entry = TaxLedgerEntry(
            tenant_id=tenant_id,
            tax_code_id=tax_code.id,
            journal_entry_id=journal_entry_id,
            source_type=source_type,
            source_id=source_id,
            taxable_base_cents=taxable_base_cents,
            tax_amount_cents=tax_amount_cents,
            tax_date=tax_date,
            country_iso2=tax_code.country_iso2,
        )
        session.add(entry)
        await session.flush()
        return entry

    @staticmethod
    async def build_tax_return_summary(
        session: AsyncSession,
        *,
        from_date: date,
        to_date: date,
        country_iso2: str | None = None,
        tenant_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Aggregate Output VAT, Input VAT, Net VAT Payable (2200), and WHT Payable (2210)."""
        stmt = (
            select(TaxLedgerEntry, TaxCode)
            .join(TaxCode, TaxCode.id == TaxLedgerEntry.tax_code_id)
            .where(
                and_(
                    TaxLedgerEntry.tax_date >= from_date,
                    TaxLedgerEntry.tax_date <= to_date,
                )
            )
        )
        if country_iso2:
            stmt = stmt.where(TaxLedgerEntry.country_iso2 == country_iso2.strip().upper())
        if tenant_id is not None:
            stmt = stmt.where(TaxLedgerEntry.tenant_id == tenant_id)

        rows = (await session.execute(stmt)).all()
        output_vat_cents = 0
        input_vat_cents = 0
        wht_payable_cents = 0
        exempt_base_cents = 0
        by_code: dict[str, dict[str, Any]] = {}

        for tle, tc in rows:
            bucket = by_code.setdefault(
                tc.code,
                {
                    "code": tc.code,
                    "name_en": tc.name_en,
                    "name_ar": tc.name_ar,
                    "tax_type": tc.tax_type,
                    "country_iso2": tc.country_iso2,
                    "gl_account_code": tc.gl_account_code,
                    "taxable_base_cents": 0,
                    "tax_amount_cents": 0,
                    "entries_count": 0,
                },
            )
            bucket["taxable_base_cents"] += tle.taxable_base_cents
            bucket["tax_amount_cents"] += tle.tax_amount_cents
            bucket["entries_count"] += 1

            if tc.tax_type == "VAT_OUTPUT":
                output_vat_cents += tle.tax_amount_cents
            elif tc.tax_type == "VAT_INPUT":
                input_vat_cents += tle.tax_amount_cents
            elif tc.tax_type == "WHT":
                wht_payable_cents += tle.tax_amount_cents
            elif tc.tax_type in {"EXEMPT", "ZERO_RATED"}:
                exempt_base_cents += tle.taxable_base_cents

        return {
            "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(),
            "country_iso2": country_iso2.upper() if country_iso2 else "ALL",
            "output_vat_cents": output_vat_cents,
            "input_vat_cents": input_vat_cents,
            "net_vat_payable_cents": output_vat_cents - input_vat_cents,
            "wht_payable_cents": wht_payable_cents,
            "exempt_base_cents": exempt_base_cents,
            "breakdown_by_code": list(by_code.values()),
        }

    @staticmethod
    def reset_tenant_zatca_chain(tenant_id: uuid.UUID | None = None) -> None:
        """Clear in-memory ZATCA chain state for a tenant (primarily for unit test isolation)."""
        key = str(tenant_id) if tenant_id is not None else "platform"
        _ZATCA_CHAIN_BY_TENANT.pop(key, None)

    @staticmethod
    def verify_tenant_zatca_chain(tenant_id: uuid.UUID | None = None) -> dict[str, Any]:
        """Verify unbroken PIH hash-chain continuity starting at ZATCA_GENESIS_HASH."""
        key = str(tenant_id) if tenant_id is not None else "platform"
        chain = _ZATCA_CHAIN_BY_TENANT.get(key, [])
        expected_pih = ZATCA_GENESIS_HASH
        broken_at_icv: int | None = None

        for idx, link in enumerate(chain, start=1):
            if link["icv"] != idx or link["previous_invoice_hash"] != expected_pih:
                broken_at_icv = link["icv"]
                break
            expected_pih = link["invoice_hash_b64"]

        return {
            "tenant_scope": key,
            "chain_length": len(chain),
            "valid": broken_at_icv is None,
            "broken_at_icv": broken_at_icv,
            "genesis_hash": ZATCA_GENESIS_HASH,
            "latest_invoice_hash_b64": chain[-1]["invoice_hash_b64"] if chain else ZATCA_GENESIS_HASH,
            "latest_icv": chain[-1]["icv"] if chain else 0,
        }

    @staticmethod
    def generate_zatca_phase2_invoice(
        *,
        tenant_id: uuid.UUID | None = None,
        invoice_number: str,
        seller_name: str,
        seller_vat: str,
        buyer_name: str,
        buyer_vat: str = "",
        subtotal_cents: int,
        vat_rate_bps: int = 1500,
        vat_cents: int | None = None,
        currency_code: str = "SAR",
        is_b2b: bool = True,
        document_type_code: str = "388",
        tenant_type: str | None = None,
        line_description: str = "Freight & Logistics Services",
        issue_datetime: datetime | None = None,
        billing_reference_id: str | None = None,
        billing_reference_uuid: str | None = None,
        instruction_note: str | None = None,
        previous_invoice_hash: str | None = None,
        icv: int | None = None,
        mode: str = "sandbox",
        private_key_pem: str | None = None,
        certificate_pem: str | None = None,
        record_in_chain: bool = True,
    ) -> dict[str, Any]:
        """Generate signed ZATCA Phase 2 UBL 2.1 XML, SHA-256 hash chain link & 9-tag TLV QR."""
        if subtotal_cents < 0:
            raise AccountingError("subtotal_cents cannot be negative.")
        norm_mode = (mode or "sandbox").strip().lower()
        if norm_mode not in {"sandbox", "simulation", "production"}:
            raise AccountingError(f"Unsupported ZATCA mode '{mode}'. Use sandbox, simulation, or production.")

        doc_code = str(document_type_code or "388").strip()
        if doc_code not in {"388", "381", "383"}:
            raise AccountingError(f"Unsupported ZATCA document_type_code '{doc_code}'. Use 388, 381, or 383.")

        exempt_locked = is_un_ngo_tax_exempt_tenant(tenant_type)
        if exempt_locked:
            supplied_vat_cents = 0 if vat_cents is None else vat_cents
            eff_vat_rate_bps, eff_vat_cents = enforce_un_ngo_zero_tax_lock(
                tenant_type,
                vat_rate_bps=vat_rate_bps,
                vat_amount_cents=supplied_vat_cents,
            )
        else:
            eff_vat_rate_bps = int(vat_rate_bps)
            expected_vat_cents = calculate_line_tax_cents(subtotal_cents, eff_vat_rate_bps)
            if vat_cents is None:
                eff_vat_cents = expected_vat_cents
            else:
                eff_vat_cents = int(vat_cents)
                if eff_vat_cents < 0:
                    raise AccountingError("ZATCA vat_cents cannot be negative.")
                if abs(eff_vat_cents - expected_vat_cents) > 1:
                    raise AccountingError(
                        f"ZATCA vat_cents ({eff_vat_cents}) does not match expected VAT ({expected_vat_cents}) at {eff_vat_rate_bps} bps."
                    )
        total_cents = int(subtotal_cents) + int(eff_vat_cents)

        if norm_mode == "production":
            if not ZATCA_VAT_PATTERN.match((seller_vat or "").strip()):
                raise AccountingError(
                    "ZATCA production mode requires a valid 15-digit Saudi VAT number (3xxxxxxxxxxxxx3)."
                )
            if not private_key_pem or not certificate_pem:
                raise AccountingError(
                    "ZATCA production mode requires tenant ECDSA private_key_pem and X.509 certificate_pem."
                )
            active_priv_pem = private_key_pem
            active_cert_pem = certificate_pem
        else:
            sb_priv, sb_cert = get_or_create_sandbox_zatca_credentials()
            active_priv_pem = private_key_pem or sb_priv
            active_cert_pem = certificate_pem or sb_cert

        priv_key = serialization.load_pem_private_key(active_priv_pem.encode("utf-8"), password=None)
        if not isinstance(priv_key, ec.EllipticCurvePrivateKey):
            raise AccountingError("ZATCA signing key must be an ECDSA private key.")
        cert = x509.load_pem_x509_certificate(active_cert_pem.encode("utf-8"))
        cert_der = cert.public_bytes(serialization.Encoding.DER)
        cert_b64 = base64.b64encode(cert_der).decode("utf-8")
        pub_bytes = priv_key.public_key().public_bytes(
            encoding=serialization.Encoding.X962,
            format=serialization.PublicFormat.UncompressedPoint,
        )

        chain_key = str(tenant_id) if tenant_id is not None else "platform"
        tenant_chain = _ZATCA_CHAIN_BY_TENANT.setdefault(chain_key, [])
        eff_icv = int(icv) if icv is not None else (len(tenant_chain) + 1)
        eff_pih = (
            previous_invoice_hash
            if previous_invoice_hash is not None
            else (tenant_chain[-1]["invoice_hash_b64"] if tenant_chain else ZATCA_GENESIS_HASH)
        )

        issue_dt = (issue_datetime or datetime.now(timezone.utc)).astimezone(timezone.utc)
        issue_date_str = issue_dt.strftime("%Y-%m-%d")
        issue_time_str = issue_dt.strftime("%H:%M:%S")
        issue_iso = issue_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        inv_uuid = str(uuid.uuid4())
        clean_seller_vat = (seller_vat or "300000000000003").strip()
        clean_buyer_vat = (buyer_vat or ("311111111100003" if is_b2b else "")).strip()

        xml_kwargs = {
            "invoice_number": invoice_number,
            "invoice_uuid": inv_uuid,
            "issue_date_str": issue_date_str,
            "issue_time_str": issue_time_str,
            "document_type_code": doc_code,
            "is_b2b": is_b2b,
            "currency_code": currency_code,
            "icv": eff_icv,
            "previous_invoice_hash": eff_pih,
            "seller_name": seller_name,
            "seller_vat": clean_seller_vat,
            "buyer_name": buyer_name,
            "buyer_vat": clean_buyer_vat,
            "subtotal_cents": subtotal_cents,
            "vat_cents": eff_vat_cents,
            "total_cents": total_cents,
            "vat_rate_bps": eff_vat_rate_bps,
            "line_description": line_description,
            "is_un_ngo_exempt": exempt_locked,
            "billing_reference_id": billing_reference_id,
            "billing_reference_uuid": billing_reference_uuid,
            "instruction_note": instruction_note,
        }

        canonical_xml = build_canonical_ubl21_xml(**xml_kwargs)
        hash_raw, hash_hex, hash_b64 = compute_ubl_invoice_hash(canonical_xml)
        sig_b64, sig_raw = sign_invoice_hash_ecdsa_p1363(active_priv_pem, hash_raw)
        signed_xml = build_signed_ubl21_xml(
            signature_value_b64=sig_b64,
            certificate_b64=cert_b64,
            **xml_kwargs,
        )

        qr_b64 = generate_zatca_phase2_qr_base64(
            seller_name=seller_name,
            vat_number=clean_seller_vat,
            timestamp_iso=issue_iso,
            total_amount_str=_format_cents_2dp(total_cents),
            vat_amount_str=_format_cents_2dp(eff_vat_cents),
            invoice_hash_bytes=hash_raw,
            ecdsa_signature_raw=sig_raw,
            public_key_bytes=pub_bytes,
            certificate_signature_bytes=cert.signature,
        )
        verification = verify_zatca_phase2_qr_base64(qr_b64)

        if record_in_chain and previous_invoice_hash is None and icv is None:
            tenant_chain.append(
                {
                    "icv": eff_icv,
                    "invoice_uuid": inv_uuid,
                    "invoice_number": invoice_number,
                    "previous_invoice_hash": eff_pih,
                    "invoice_hash_b64": hash_b64,
                    "invoice_hash_hex": hash_hex,
                    "issued_at": issue_iso,
                }
            )

        return {
            "invoice_uuid": inv_uuid,
            "invoice_number": invoice_number,
            "document_type_code": doc_code,
            "invoice_subtype": "0100000" if is_b2b else "0200000",
            "currency_code": currency_code.upper(),
            "subtotal_cents": int(subtotal_cents),
            "vat_rate_bps": eff_vat_rate_bps,
            "vat_cents": int(eff_vat_cents),
            "total_cents": int(total_cents),
            "tax_category": "E" if exempt_locked else ("Z" if eff_vat_rate_bps == 0 else "S"),
            "is_un_ngo_exempt": exempt_locked,
            "icv": eff_icv,
            "previous_invoice_hash": eff_pih,
            "invoice_hash_hex": hash_hex,
            "invoice_hash_b64": hash_b64,
            "signature_b64": sig_b64,
            "qr_code_base64": qr_b64,
            "qr_verification": verification,
            "qr_verified": bool(verification["valid"] and verification["ecdsa_signature_valid"]),
            "ubl_xml": signed_xml,
            "canonical_xml": canonical_xml,
            "mode": norm_mode,
            "simulated": norm_mode != "production",
            "certified_production_gateway": False,
        }
