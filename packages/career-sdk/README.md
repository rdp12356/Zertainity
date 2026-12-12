# Zertainity Career SDK

A small, dependency-free ESM library for transparent career-interest exploration. It implements a simple, unvalidated scoring model using the six RIASEC dimensions (Realistic, Investigative, Artistic, Social, Enterprising, Conventional). It does not contain proprietary Zertainity data or call any server.

## Development

Node.js 22 or later. From this directory, run `npm test`, `npm run lint` (syntax checks), `npm run build` and `npm pack --dry-run`. No dependencies need installation.

## Example

```js
import { DIMENSIONS, scoreInterests, rankInterests, matchPathways } from "./index.mjs";
const responses = DIMENSIONS.map((dimension, i) => ({
  id: "example-" + i, dimension, rating: i % 6
}));
const profile = scoreInterests(responses);
console.log(rankInterests(profile));
console.log(matchPathways(profile, [
  { id: "synthetic-path", interests: { R: 0.3, I: 0.8, A: 0.5, S: 0.4, E: 0.2, C: 0.6 } }
]));
```

Each rating is an integer 0–5, with at least one unique response per dimension. Scores are dimension means normalized to 0–1; ties follow RIASEC order. Pathway matching uses one minus mean absolute distance, with deterministic ID tie-breaking. All six dimensions must be provided. The caller supplies the questionnaire and candidate profiles; these examples are synthetic. ESM imports and TypeScript declarations are included. No registry publication is claimed.

## Limitations and responsible use

This is not a validated psychological instrument, aptitude test, admissions decision tool or substitute for a qualified career counsellor. The score is a similarity heuristic, not a probability of success. Do not use it to exclude students from opportunities. Do not put real student data in issues, tests or examples.

## License

Apache-2.0 applies to this directory only. The commercial Zertainity application, brand and catalog data outside this directory remain separately licensed. No trademark rights are granted.
