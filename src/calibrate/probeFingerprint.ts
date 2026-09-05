/**
 * probe:fingerprint: print the golden fingerprint of the fixed twelve-match
 * set. tests/golden.test.ts holds the frozen value; updating it is a
 * reviewed act, so this never writes the test file.
 */

import { gyreEngine } from "../engine/engine";
import { fingerprintMany, fingerprintMatch } from "../replay/fingerprint";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { goldenRequests } from "../../tests/fixtures/teams";

const results = goldenRequests().map((req) => gyreEngine.simulate(req, new Rng("gyre-golden").fork(labels.match(req.matchId))));
for (const r of results) console.log(`${r.matchId.padEnd(10)} ${String(r.score.home).padStart(2)}-${String(r.score.away).padEnd(2)} ${r.method.padEnd(10)} ${fingerprintMatch(r)}`);
console.log(`\nGOLDEN = "${fingerprintMany(results)}"`);
console.log("Paste into tests/golden.test.ts and explain the change in the commit message.");
