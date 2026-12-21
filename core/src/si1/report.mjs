import {compareDeclarations} from './declarations.mjs';
import {assessEvidence} from './assessment.mjs';

// SI1 reads the active comparison. It never selects a rule, alters pairs or authenticates hardware.
export function independenceAssessment(summary, observations, mapped) {
  if (!observations) return null;
  const o = observations;
  const declarations = compareDeclarations(o.series, mapped);
  const assessment = assessEvidence(o, declarations);
  const series = o.series.map(id => {
    const {header, count} = summary.series[id-1];
    return {id, header, eligible:count};
  });
  return {
    schema:'SECURITE-SI1/1', build:'0.9.22-lab', fixture:summary.fixture, pooled:summary.pooled,
    series, mapSha256:mapped?.sha256 ?? null, observations:o, declarations,
    assessment,
    reference:'Pair numbers are 1-based in comparison.pairs of the hashed MC1 report. Runs count consecutive matched pairs within one segment and may span unpaired samples. Field strings exclude header and checksum. Counts describe this selection only.'
  };
}
