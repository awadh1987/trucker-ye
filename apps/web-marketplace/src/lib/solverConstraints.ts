export interface SolverConstraintInput {
  grossFreightCents: number;
  requestedFuelAdvanceCents: number;
  sourceGlAccount: string;
  hsCode: string;
  exemptionHsCodes: string[];
  exemptionExpired: boolean;
}

export interface SolverConstraintResult {
  escrow1010Blocked: boolean;
  fuelAdvanceCappedCents: number;
  fuelAdvanceExceeded: boolean;
  hsExemptionValid: boolean;
  violations: string[];
}

export function evaluateSolverConstraints(input: SolverConstraintInput): SolverConstraintResult {
  const violations: string[] = [];
  const escrow1010Blocked = input.sourceGlAccount.trim() === '1010';
  if (escrow1010Blocked) {
    violations.push('ESCROW_1010_DIRECT_MUTATION_BLOCKED');
  }

  const safeGross = Math.max(0, Math.round(input.grossFreightCents));
  const safeReq = Math.max(0, Math.round(input.requestedFuelAdvanceCents));
  const fuelAdvanceCappedCents = Math.floor((safeGross * 40) / 100);
  const fuelAdvanceExceeded = safeGross > 0 && safeReq > fuelAdvanceCappedCents;
  if (fuelAdvanceExceeded) {
    violations.push('FUEL_ADVANCE_EXCEEDS_40PCT_CAP');
  }

  let hsExemptionValid = true;
  if (input.exemptionExpired) {
    hsExemptionValid = false;
    violations.push('EXEMPTION_EXPIRED');
  }
  const cleanHs = input.hsCode.trim();
  const allowedSet = new Set(input.exemptionHsCodes.map((c) => c.trim()).filter(Boolean));
  if (cleanHs && allowedSet.size > 0 && !allowedSet.has(cleanHs)) {
    hsExemptionValid = false;
    violations.push('HS_CODE_NOT_COVERED_BY_EXEMPTION');
  }

  return {
    escrow1010Blocked,
    fuelAdvanceCappedCents,
    fuelAdvanceExceeded,
    hsExemptionValid,
    violations,
  };
}
