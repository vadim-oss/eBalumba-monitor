function uniqueId(ids: string[] | null | undefined): string | null {
  const unique = [...new Set((ids ?? []).filter(Boolean))];
  if (unique.length !== 1) {
    return null;
  }
  return unique[0];
}

/** The signal's district when it names exactly one. */
export function signalDistrictId(signal: {
  districtIds?: string[] | null;
}): string | null {
  return uniqueId(signal.districtIds);
}

export function signalScope(signal: {
  countryIds?: string[];
  communityIds?: string[];
  stateIds?: string[];
}): {
  countryId: string | null;
  communityId: string | null;
  stateId: string | null;
} {
  const countryIds = [...new Set((signal.countryIds ?? []).filter(Boolean))];
  const communityIds = [
    ...new Set((signal.communityIds ?? []).filter(Boolean)),
  ];
  const stateIds = [...new Set((signal.stateIds ?? []).filter(Boolean))];
  if (countryIds.length > 1 || communityIds.length > 1 || stateIds.length > 1) {
    return { countryId: null, communityId: null, stateId: null };
  }
  return {
    countryId: countryIds[0] ?? null,
    communityId: communityIds[0] ?? null,
    stateId: stateIds[0] ?? null,
  };
}
