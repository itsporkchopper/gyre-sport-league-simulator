/**
 * Simulating a matchday.
 *
 * Every fixture on a matchday is independent: its request is built from the
 * state before the matchday and its stream is a labelled fork keyed on the
 * fixture id. `prepareMatchday` therefore produces self-contained jobs that
 * any thread can run, and `ingestMatchday` folds the results back in fixture
 * order, so a sharded run is byte-identical to the inline one.
 */

import type { MatchEngine, MatchResult } from "../engine/types";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { ingestResult } from "./ingest";
import { prepareFixture } from "./request";
import type { Fixture } from "./schedule";
import { seasonRng } from "./support";
import type { LeagueState, MatchBox, MatchStage, PreparedMatch } from "./types";

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const prepareMatchday = (state: LeagueState, fixtures: readonly Fixture[], stage: MatchStage): PreparedMatch[] => {
	const root = seasonRng(state);
	return [...fixtures].sort(byId).map((f) => ({ ...prepareFixture(state, f, stage), rngState: root.fork(labels.match(f.id)).getState() }));
};

export const simulatePrepared = (engine: MatchEngine, job: PreparedMatch): MatchResult => engine.simulate(job.request, Rng.fromState(job.rngState));

export const ingestMatchday = (state: LeagueState, prepared: readonly PreparedMatch[], results: readonly MatchResult[]): MatchBox[] => {
	if (prepared.length !== results.length) throw new Error(`ingestMatchday: ${prepared.length} jobs but ${results.length} results`);
	const out: MatchBox[] = [];
	for (let i = 0; i < prepared.length; i++) out.push(ingestResult(state, prepared[i]!, results[i]!));
	return out;
};

export const simulateMatchday = (state: LeagueState, engine: MatchEngine, fixtures: readonly Fixture[], stage: MatchStage): MatchBox[] => {
	const prepared = prepareMatchday(state, fixtures, stage);
	return ingestMatchday(state, prepared, prepared.map((job) => simulatePrepared(engine, job)));
};
