/**
 * Phrase banks. Variety without randomness: the renderer picks a variant by
 * hashing the event's kind and index, with an anti-repeat memory per bank.
 */

export type Bank = readonly string[];

export const BANKS = {
	spin: ["Whistle. The Keep turns {direction}; the ball rolls out toward six.", "The Spin: Window at twelve, ball out of the Spout toward six, Keep turning {direction}."],
	spoutUncontested: ["{player} takes the Spout unopposed; anchored early.", "{player} is first to the Spout with nobody near. {team} ball."],
	spoutContested: ["{team} win the Spout scramble: {player} first to it, {lip} s off the lip.", "Scramble at the Spout and {player} comes out with it for {team}."],
	spoutStolen: ["{player} steals the Spout for {team}. The scorers lose the ball.", "Spout press pays: {player} collects for {team} before the anchor arrives."],
	pass: ["{from} to {to}, {dist} m.", "{from} finds {to}.", "{from} moves it on to {to}."],
	passFail: ["{from} looks for {to} and the pass is off; loose ball.", "{from} throws for {to}; it goes down."],
	wallPass: ["Wall pass: {from} off the coping at {clock} for {to}, and {to} runs onto it.", "{from} plays the coping and {to} collects on the run."],
	wallPassFail: ["{from} tries the coping for {to}; the rebound is away from him.", "Wall pass from {from} skids off the coping past {to}."],
	catchLoose: ["{player} picks it up {zone}.", "Loose ball, gathered by {player} {zone}."],
	carry: ["{player} carries, {steps} steps, {zone}.", "{player} takes {steps} steps toward the shelf."],
	release: ["{player} rolls it past the shadow and goes after it.", "Release-and-recover from {player}."],
	recover: ["{player} recovers it; the count restarts.", "{player} back on it."],
	score2: ["{player} from {radius}, {edge}, Window at {clock}: TWO.", "{player} lets it go from {radius}, {edge}, and it drops through. Two points.", "{player} leads the Window from {radius} and hits it. Two."],
	score1: ["{player} jabs it in from {radius}. One point.", "{player} pushes it through the Window from {radius}, {edge}. One.", "Inside the Cinder, {player} scores from {radius}."],
	scoreDeflected: ["{player} throws, a defender gets a palm on it, and it still falls: one point, defender's touch (law 4.4).", "Blocked and in anyway. One point to {team} off the defender's hand."],
	scoreTipped: ["{player} scores from {radius}; the Warden's fingertip did not change it. {points} points stand.", "A touch from the Warden but the ball is through: {points} to {team}."],
	scoreKicked: ["{player} kicks it in from the ground. One point.", "Kicked into the Window by {player}; one point."],
	stillMade: ["Still Shot: Keep halted, Window facing {player} on the Cinder line, and {player} makes it. One point.", "{player} steps up for the Still Shot and buries it."],
	stillMissed: ["Still Shot: {player} throws with the Keep halted and misses; the drum turns again and the ball is live.", "{player} misses the Still Shot. Play on."],
	shotBlockedWarden: ["{player} shoots from {radius}; {blocker} reaches over the Collar and gets a palm on it.", "{blocker} blocks {player} at the Collar."],
	shotBlockedOther: ["{player}'s shot is blocked by {blocker}.", "{blocker} gets a hand to {player}'s throw."],
	shotRim: ["{player} from {radius}: clips the Throat and drops dead.", "{player} hits the edge of the Window from {radius}; no score."],
	shotShort: ["{player} from {radius}: under the sill.", "{player}'s throw dies below the Window."],
	shotWide: ["{player} from {radius}, {edge}: off the drum, the Window already gone.", "{player} shoots late into the cone from {radius} and misses wide."],
	shotOverCoping: ["{player}'s throw sails over the coping. Dead ball; free pass to {other}.", "Over the top from {player}. Free pass the other way."],
	turnoverIntercept: ["{by} intercepts. {team} lose it.", "Picked off by {by}."],
	turnoverStrip: ["{by} strips {player}, ball only. Turnover.", "{by} takes it clean off {player}."],
	turnoverSteps: ["Four-and-four: {player} ({team}) held it too long. Minor foul; free pass to {other}.", "{player} ({team}) exceeds four steps. Minor foul; free pass to {other}."],
	turnoverSeconds: ["Four seconds on {player} ({team}). Minor foul; free pass to {other}.", "{player} ({team}) is caught holding it. Four seconds; minor foul, free pass to {other}."],
	turnoverCoping: ["Over the coping; free pass to {other}.", "Ball out over the top. {other} restart."],
	turnoverSpout: ["{team} lose their own Spout.", "The Spout goes the other way."],
	// The foul call names the offender, their team and the offence from the 7.8
	// table; the renderer appends the sanction, which is never a phrase bank.
	foulWithVictim: ["{foul}: {offender} ({team}) {verb} {victim}.", "The Arbiter has {offender} ({team}) for {foulLower} on {victim}."],
	foulNoVictim: ["{foul} on {offender} ({team}).", "{offender} ({team}) is pulled up for {foulLower}."],
	crowding: ["Crowding on {offender} ({team}): a zone over its occupancy limit.", "{offender} ({team}) breaks the occupancy limit. Crowding."],
	advantageLapsed: ["Advantage over.", "The advantage lapses."],
	freePass: ["{taker} takes the free pass {zone}.", "Free pass to {team}, {taker} {zone}."],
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
	leadChange: ["{team} take the lead.", "Lead change: {team} in front."],
	tie: ["Level again.", "All square."],
} as const;

export type BankId = keyof typeof BANKS;
