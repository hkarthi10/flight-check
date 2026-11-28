export function parseRateMap(input = "") {
  return Object.fromEntries(
    String(input || "")
      .split(",")
      .filter(Boolean)
      .map((part) => {
        const [name, value] = part.split("=");
        return [String(name ?? "").trim(), Number(value)];
      })
      .filter(([name]) => name.length > 0),
  );
}

export function rateForArm(rates, arm) {
  const key = Object.keys(rates).find((k) => k.toLowerCase() === String(arm).toLowerCase());
  return key === undefined ? undefined : rates[key];
}

export function unmatchedRateKeys(rates, arms) {
  const seen = new Set(arms.map((arm) => String(arm).toLowerCase()));
  return Object.keys(rates).filter((key) => !seen.has(key.toLowerCase()));
}
