const coverageWeight = 2;
const gravity = 1.8;
export function score(sources: number, votes: number, ageHours: number) {
  return (
    (sources * coverageWeight + Math.max(0, votes)) /
    (Math.max(0, ageHours) + 2) ** gravity
  );
}
// Apply the same ordering before LIMIT to avoid loading the entire archive.
export const rankingSql = `(source_count * ${coverageWeight} + max(0,votes_count)) /
 pow(max(0,(? - first_seen_at)/3600000.0) + 2,${gravity}) DESC`;
