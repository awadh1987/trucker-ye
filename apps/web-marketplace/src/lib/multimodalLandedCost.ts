export type MultimodalMode = 'SEA' | 'AIR' | 'ROAD' | 'RAIL';

export interface LandedCostPreview {
  cifCents: number;
  grossDutyCents: number;
  netDutyCents: number;
  grossVatCents: number;
  netVatCents: number;
  exemptionSavingsCents: number;
  totalLandedCostCents: number;
}

export function computeLandedCostCents(params: {
  cargoDeclaredValueCents: number;
  baseFreightCents: number;
  insuranceCents: number;
  handlingCents: number;
  drayageCents: number;
  customsDutyBps: number;
  vatBps: number;
  exemptionActive: boolean;
}): LandedCostPreview {
  const cifCents =
    Math.max(0, Math.round(params.cargoDeclaredValueCents)) +
    Math.max(0, Math.round(params.baseFreightCents)) +
    Math.max(0, Math.round(params.insuranceCents));
  const grossDutyCents = Math.round((cifCents * Math.max(0, params.customsDutyBps)) / 10_000);
  const netDutyCents = params.exemptionActive ? 0 : grossDutyCents;
  const grossVatCents = Math.round(((cifCents + netDutyCents) * Math.max(0, params.vatBps)) / 10_000);
  const netVatCents = params.exemptionActive ? 0 : grossVatCents;
  const exemptionSavingsCents = grossDutyCents - netDutyCents + (grossVatCents - netVatCents);
  const totalLandedCostCents =
    cifCents +
    Math.max(0, Math.round(params.handlingCents)) +
    Math.max(0, Math.round(params.drayageCents)) +
    netDutyCents +
    netVatCents;

  return {
    cifCents,
    grossDutyCents,
    netDutyCents,
    grossVatCents,
    netVatCents,
    exemptionSavingsCents,
    totalLandedCostCents,
  };
}
