// SPDX-License-Identifier: Apache-2.0
export type Dimension = "R" | "I" | "A" | "S" | "E" | "C";
export type Profile = Record<Dimension, number>;
export interface Response { id: string; dimension: Dimension; rating: number }
export interface Pathway { id: string; interests: Profile }
export const DIMENSIONS: readonly Dimension[];
export function scoreInterests(responses: readonly Response[]): Profile;
export function rankInterests(scores: Profile): { dimension: Dimension; score: number }[];
export function matchPathways(scores: Profile, pathways: readonly Pathway[]): {
  id: string; score: number; differences: { dimension: Dimension; difference: number }[];
}[];
