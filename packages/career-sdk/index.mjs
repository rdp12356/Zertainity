// SPDX-License-Identifier: Apache-2.0
export const DIMENSIONS = Object.freeze(["R", "I", "A", "S", "E", "C"]);
function record(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}
function number(value, max, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
    throw new RangeError(label + " must be a finite number between 0 and " + max);
  }
}
function profile(value) {
  record(value, "profile");
  if (Object.keys(value).length !== DIMENSIONS.length ||
      DIMENSIONS.some(d => !Object.hasOwn(value, d))) {
    throw new TypeError("profile must contain exactly R, I, A, S, E, C");
  }
  for (const d of DIMENSIONS) number(value[d], 1, d);
}
export function scoreInterests(responses) {
  if (!Array.isArray(responses) || responses.length === 0) {
    throw new TypeError("responses must be a nonempty array");
  }
  const totals = Object.fromEntries(DIMENSIONS.map(d => [d, 0]));
  const counts = Object.fromEntries(DIMENSIONS.map(d => [d, 0]));
  const ids = new Set();
  for (const response of responses) {
    record(response, "response");
    const { id, dimension, rating } = response;
    if (typeof id !== "string" || id.trim() === "" || ids.has(id.trim())) {
      throw new TypeError("response ids must be unique nonempty strings");
    }
    if (!DIMENSIONS.includes(dimension)) throw new TypeError("unknown dimension");
    number(rating, 5, "rating");
    if (!Number.isInteger(rating)) throw new RangeError("rating must be an integer");
    ids.add(id.trim());
    totals[dimension] += rating;
    counts[dimension]++;
  }
  if (DIMENSIONS.some(d => counts[d] === 0)) {
    throw new RangeError("at least one response per dimension is required");
  }
  return Object.fromEntries(DIMENSIONS.map(d => [d, totals[d] / (5 * counts[d])]));
}
export function rankInterests(scores) {
  profile(scores);
  return DIMENSIONS.map(dimension => ({ dimension, score: scores[dimension] }))
    .sort((a, b) => b.score - a.score || DIMENSIONS.indexOf(a.dimension) - DIMENSIONS.indexOf(b.dimension));
}
export function matchPathways(scores, pathways) {
  profile(scores);
  if (!Array.isArray(pathways)) throw new TypeError("pathways must be an array");
  const ids = new Set();
  return pathways.map(pathway => {
    record(pathway, "pathway");
    const { id, interests } = pathway;
    if (typeof id !== "string" || id.trim() === "" || ids.has(id.trim())) {
      throw new TypeError("pathway ids must be unique nonempty strings");
    }
    ids.add(id.trim());
    profile(interests);
    const differences = DIMENSIONS.map(dimension => ({
      dimension, difference: Math.abs(scores[dimension] - interests[dimension])
    }));
    const score = 1 - differences.reduce((sum, d) => sum + d.difference, 0) / DIMENSIONS.length;
    return { id, score, differences };
  }).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
