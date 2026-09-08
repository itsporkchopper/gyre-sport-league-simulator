/**
 * Phrase banks. Variety without randomness: the renderer picks a variant by
 * hashing the event's kind and index, with an anti-repeat memory per bank.
 *
 * Two variants and an anti-repeat rule is not variety, it is a metronome: the
 * rule forces a different index than last time, so a two-entry bank strictly
 * alternates and a reader of a six-hundred-event match sees one pair of
 * sentences ping-pong three hundred times. Every bank a match hits more than a
 * handful of times now carries five or six, which is the point at which the
 * anti-repeat rule stops being the only thing choosing.
 *
 * A bank id may carry a SITUATION suffix -- `score2.clutch`, `score1.blowout`
 * -- and the renderer prefers it when the moment qualifies, falling back to the
 * plain bank when the variant does not exist. A go-ahead two inside the last
 * three minutes should not read like the same two in a twenty-point match, and
 * before this it did.
 */

export type Bank = readonly string[];

export const BANKS = {
	spin: ["Whistle. The Keep turns {direction}; the ball rolls out toward six.", "The Spin: Window at twelve, ball out of the Spout toward six, Keep turning {direction}."],
	spoutUncontested: ["{player} takes the Spout unopposed; anchored early.", "{player} is first to the Spout with nobody near. {team} ball."],
	spoutContested: ["{team} win the Spout scramble: {player} first to it, {lip} s off the lip.", "Scramble at the Spout and {player} comes out with it for {team}."],
	spoutStolen: ["{player} steals the Spout for {team}. The scorers lose the ball.", "Spout press pays: {player} collects for {team} before the anchor arrives."],
	pass: ["{from} to {to}, {dist} m.", "{from} finds {to}.", "{from} moves it on to {to}.", "{from} slides it {dist} m to {to}.", "Quick ball, {from} to {to}.", "{to} shows for it and {from} obliges."],
	passFail: ["{from} looks for {to} and the pass is off; loose ball.", "{from} throws for {to}; it goes down.", "{from} overhits it and {to} never had a chance.", "Poor ball from {from}, and it is loose.", "{from} to {to} -- and straight into the floor."],
	wallPass: ["Wall pass: {from} off the coping at {clock} for {to}, and {to} runs onto it.", "{from} plays the coping and {to} collects on the run.", "{from} uses the wall at {clock}; {to} is there.", "Off the coping from {from}, and {to} is away with it."],
	wallPassFail: ["{from} tries the coping for {to}; the rebound is away from him.", "Wall pass from {from} skids off the coping past {to}."],
	catchLoose: ["{player} picks it up {zone}.", "Loose ball, gathered by {player} {zone}.", "{player} is quickest to it {zone}.", "It sits up {zone} and {player} claims it.", "{player} scoops it {zone}."],
	carry: ["{player} carries, {steps} steps, {zone}.", "{player} takes {steps} steps toward the shelf.", "{player} drives {zone}, {steps} steps of it.", "{steps} steps from {player}, {zone}.", "{player} puts his head down and goes, {zone}."],
	release: ["{player} rolls it past the shadow and goes after it.", "Release-and-recover from {player}.", "{player} puts it on the floor past his marker and chases.", "{player} lets it go and backs himself to get there first."],
	recover: ["{player} recovers it; the count restarts.", "{player} back on it."],
	score2: ["{player} from {radius}, {edge}, Window at {clock}: TWO.", "{player} lets it go from {radius}, {edge}, and it drops through. Two points.", "{player} leads the Window from {radius} and hits it. Two.", "From {radius}, {edge} -- {player} times the Window at {clock}. Two.", "{player} reads the turn from {radius} and puts it through for two.", "Two for {team}: {player} from {radius}, {edge}."],
	score1: ["{player} jabs it in from {radius}. One point.", "{player} pushes it through the Window from {radius}, {edge}. One.", "Inside the Cinder, {player} scores from {radius}.", "{player} gets it up and in from {radius}. One.", "Close range for {player} at {radius}, and it is one.", "One for {team}, {player} from {radius}."],
	scoreDeflected: ["{player} throws, a defender gets a palm on it, and it still falls: one point, defender's touch (law 4.4).", "Blocked and in anyway. One point to {team} off the defender's hand."],
	scoreTipped: ["{player} scores from {radius}; the Warden's fingertip did not change it. {points} points stand.", "A touch from the Warden but the ball is through: {points} to {team}."],
	scoreKicked: ["{player} kicks it in from the ground. One point.", "Kicked into the Window by {player}; one point."],
	stillMade: ["Still Shot: Keep halted, Window facing {player} on the Cinder line, and {player} makes it. One point.", "{player} steps up for the Still Shot and buries it."],
	stillMissed: ["Still Shot: {player} throws with the Keep halted and misses; the drum turns again and the ball is live.", "{player} misses the Still Shot. Play on."],
	shotBlockedWarden: ["{player} shoots from {radius}; {blocker} reaches over the Collar and gets a palm on it.", "{blocker} blocks {player} at the Collar."],
	shotBlockedOther: ["{player}'s shot is blocked by {blocker}.", "{blocker} gets a hand to {player}'s throw."],
	shotRim: ["{player} from {radius}: clips the Throat and drops dead.", "{player} hits the edge of the Window from {radius}; no score.", "Off the Throat from {radius}; {player} is close.", "{player} rattles it out from {radius}.", "That is the frame -- {player} from {radius}, and away."],
	shotShort: ["{player} from {radius}: under the sill.", "{player} throws and it dies below the Window.", "Short from {radius}; {player} had nothing left in it.", "{player} drops it under the sill from {radius}.", "Not enough on it from {player} at {radius}."],
	shotWide: ["{player} from {radius}, {edge}: off the drum, the Window already gone.", "{player} shoots late into the cone from {radius} and misses wide.", "{player} chases the Window from {radius} and it has gone; off the drum.", "Wide from {radius}: {player} was a beat behind the turn.", "{player} lets go from {radius}, {edge}, and finds only drum."],
	shotOverCoping: ["{player}'s throw sails over the coping. Dead ball; free pass to {other}.", "Over the top from {player}. Free pass the other way."],
	turnoverIntercept: ["{by} intercepts. {team} lose it.", "Picked off by {by}.", "{by} reads it and takes it; {team} ball gone.", "Straight to {by}; {team} give it away.", "{by} steps in front of it."],
	turnoverStrip: ["{by} strips {player}, ball only. Turnover.", "{by} takes it clean off {player}.", "{player} is dispossessed; {by} did not touch him.", "Clean hands from {by}, and {player} has nothing.", "{by} rips it away from {player}."],
	turnoverSteps: ["Four-and-four: {player} ({team}) held it too long. Minor foul; free pass to {other}.", "{player} ({team}) exceeds four steps. Minor foul; free pass to {other}."],
	turnoverSeconds: ["Four seconds on {player} ({team}). Minor foul; free pass to {other}.", "{player} ({team}) is caught holding it. Four seconds; minor foul, free pass to {other}."],
	turnoverCoping: ["Over the coping; free pass to {other}.", "Ball out over the top. {other} restart."],
	turnoverSpout: ["{team} lose their own Spout.", "The Spout goes the other way."],
	// The foul call names the offender, their team and the offence from the 7.8
	// table; the renderer appends the sanction, which is never a phrase bank.
	foulWithVictim: ["{foul}: {offender} ({team}) {verb} {victim}.", "The Arbiter has {offender} ({team}) for {foulLower} on {victim}.", "Whistle: {offender} ({team}) {verb} {victim}.", "{victim} goes down; {foulLower} against {offender} ({team}).", "That is {foulLower} -- {offender} ({team}) on {victim}."],
	foulNoVictim: ["{foul} on {offender} ({team}).", "{offender} ({team}) is pulled up for {foulLower}.", "Whistle against {offender} ({team}): {foul}.", "{foul}, and it is {offender} ({team}).", "The Arbiter calls {foulLower} on {offender} ({team})."],
	crowding: ["Crowding on {offender} ({team}): a zone over its occupancy limit.", "{offender} ({team}) breaks the occupancy limit. Crowding."],
	advantageLapsed: ["Advantage over.", "The advantage lapses."],
	freePass: ["{taker} takes the free pass {zone}.", "Free pass to {team}, {taker} {zone}.", "{taker} restarts it {zone}.", "{team} have it back; {taker} {zone}.", "Play restarts with {taker} {zone}."],
	band: ["Band switch: {outgoing} steps out on the trailing edge, {incoming} takes the Ring.", "The bands go from {outgoing} to {incoming}."],
	bandBotched: ["Band switch botched: {incoming} is in the Ring before {outgoing} is out. Crowding.", "A fumbled hand-off between {outgoing} and {incoming}; Crowding."],
	sub: ["Substitution for {team}: {in} on for {out} at the gate.", "{out} off, {in} on through the {team} gate."],
	exclusionEnd: ["{player} returns from the bench. {team} back to seven.", "Two minutes served; {player} re-enters."],
	dismissal: ["{player} is dismissed: a second major. {team} play on without replacement.", "Second major for {player}. Off for the match."],
	clockStop: ["Clock stopped ({reason}).", "The Arbiter stops the clock: {reason}."],
	clockStart: ["Clock running.", "Play on; clock running."],
	turnStart1: ["Turn one. Keep clockwise. Home defend the right-hand semicircle for the Spin."],
	turnStart2: ["Turn two. The Keep reverses: counter-clockwise now (law 1.2). Benches switched."],
	turnStart3: ["Turn three. Clockwise again. Benches stay as they were."],
	turnStart4: ["Level after three Turns. The Sudden Turn: clockwise, first score wins, ten minutes at most."],
	turnStart5: ["Still level. Still Shot shootout: three each from the Cinder line, then sudden death."],
	turnEnd: ["End of {turnName}. {home} {hs}, {away} {as}.", "{turnName} over: {home} {hs}, {away} {as}."],
	matchEnd: ["Full time: {home} {hs}, {away} {as} ({method}).", "That is the match. {home} {hs}, {away} {as}, decided in {method}."],
	// Situational variants. `pick` prefers `bank.situation` when the moment
	// qualifies and falls back to the plain bank when the variant does not
	// exist, so a situation only needs the banks it has something to say about.
	"score2.clutch": ["{player} from {radius}, {edge}, with the match on it: TWO.", "Nerve from {player} at {radius}. Two, and it matters.", "{player} takes it on from {radius} with the clock against him and buries it. Two."],
	"score1.clutch": ["{player} goes to the Window from {radius} when it counts. One.", "One for {team}, and at this stage every one of them counts.", "{player} finds a point from {radius} with the clock running down."],
	"score2.blowout": ["{player} adds two from {radius}; this is long decided.", "Two more for {team} from {player} at {radius}, into a match that has gone.", "{player} from {radius}, {edge}. Two, for the record."],
	"score1.blowout": ["{player} takes the point from {radius}. Academic now.", "One more for {team}; the margin was never in question.", "{player} scores from {radius} against a side that has stopped."],
	"score2.run": ["{player} again, from {radius}. Two more, and {team} have not stopped.", "That is a run: {player} from {radius}, {edge}, two.", "{team} keep coming -- {player} from {radius} for two."],
	"score1.run": ["{player} from {radius}. One more, and {team} are on a run.", "Another for {team}, {player} inside the Cinder.", "{team} score again through {player} from {radius}."],
	"shotWide.clutch": ["{player} from {radius} with everything on it, and he has missed it wide.", "Wide from {player} at {radius}; that was the chance."],
	"shotRim.clutch": ["{player} from {radius} -- off the Throat. Agonising.", "The Throat denies {player} from {radius} at the worst moment."],
	leadChange: ["{team} take the lead.", "Lead change: {team} in front.", "{team} are ahead for the first time in a while.", "That puts {team} in front."],
	tie: ["Level again.", "All square."],
} as const;

export type BankId = keyof typeof BANKS;
