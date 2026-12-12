// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { DIMENSIONS, scoreInterests, rankInterests, matchPathways } from "./index.mjs";
const responses = DIMENSIONS.map((dimension, i) => ({id: dimension, dimension, rating: i % 6}));
const flat = Object.fromEntries(DIMENSIONS.map(d => [d, 0.5]));
test("normalizes each dimension independently", () => {
  const scores = scoreInterests([...responses, {id:"r2",dimension:"R",rating:4}]);
  assert.deepEqual(scores,{R:0.4,I:0.2,A:0.4,S:0.6,E:0.8,C:1});
});
test("rejects missing dimensions and empty responses", () => {
  assert.throws(() => scoreInterests([]));
  assert.throws(() => scoreInterests(responses.slice(1)));
});
test("rejects duplicate ids, including whitespace", () => {
  assert.throws(() => scoreInterests([...responses,{...responses[0],id:" R "}]));
});
test("rejects invalid ratings and dimensions", () => {
  for (const rating of [-1, 6, NaN, Infinity, 1.5, "4"]) {
    assert.throws(() => scoreInterests([{...responses[0],rating},...responses.slice(1)]));
  }
  assert.throws(() => scoreInterests([{...responses[0],dimension:"X"},...responses.slice(1)]));
});
test("ranks deterministically when interests tie", () => {
  assert.deepEqual(rankInterests(flat).map(x=>x.dimension),DIMENSIONS);
});
test("matches exact and distant pathways transparently", () => {
  const zero = Object.fromEntries(DIMENSIONS.map(d => [d,0]));
  const one = Object.fromEntries(DIMENSIONS.map(d => [d,1]));
  const matches=matchPathways(zero,[{id:"far",interests:one},{id:"near",interests:zero}]);
  assert.equal(matches[0].score,1);
  assert.equal(matches[1].score,0);
  assert.equal(matches[0].differences.length,6);
});
test("sorts tied pathways by id without mutating input", () => {
  const paths=[{id:"z",interests:flat},{id:"a",interests:flat}];
  assert.deepEqual(matchPathways(flat,paths).map(x=>x.id),["a","z"]);
  assert.equal(paths[0].id,"z");
  assert.deepEqual(matchPathways(flat,[]),[]);
});
test("rejects invalid profiles and duplicate pathways", () => {
  assert.throws(()=>rankInterests({...flat,R:NaN}));
  assert.throws(()=>rankInterests({...flat,X:0}));
  assert.throws(()=>matchPathways(flat,[{id:"a",interests:flat},{id:"a",interests:flat}]));
});
