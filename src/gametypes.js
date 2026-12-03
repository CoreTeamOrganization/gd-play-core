// What kind of game it is, and how Claude plays each kind. Shared by every GD tool (QA Autopilot, Game Probe,
// Analytics Autopilot): the "how to play" part is the same for all tools, and each tool adds its own ending
// (qa: what to test, probe: what to write down, analytics: which events and ads to cover).
// Learned on real phones: a mini game collection, a makeover game, an idle coin pusher (Analytics Autopilot), runners
// (Pencil Run) and a hit / ragdoll game (Crazy Roommate, QA Autopilot).

export const GAME_TYPES = {
  // Analytics Autopilot calls this one 'linear'.
  levels: {
    label: 'Level puzzle',
    hint: 'Levels one after another. Claude plays levels, wins, loses and retries.',
  },
  minigames: {
    label: 'Mini games',
    hint: 'Many small games in one app. Claude plays several different ones, and the report covers the mechanics of each.',
  },
  makeover: {
    label: 'Makeover',
    hint: 'Clean, treat and dress up a character, pet or room step by step. Claude finishes whole levels and the report lists every step.',
  },
  simulation: {
    label: 'Simulation',
    hint: 'Run a shop, farm, restaurant or city. Claude serves customers, upgrades and expands.',
  },
  runner: {
    label: 'Runner / arcade',
    hint: 'Runners and other fast games. Claude plans each stretch from a paused screenshot, then steers. Dodge-or-die runners: it tests menus, fail screen and revive, not long runs.',
  },
  driving: {
    label: 'Driving',
    hint: 'Car, bus, bike, truck, taxi, parking and racing games. Claude holds the gas and steers with two fingers, reads the minimap route before each stretch and drives in planned legs.',
  },
  hit: {
    label: 'Hit / ragdoll',
    hint: 'Stress relief games: hit, throw or use weapons on a character to fill a KO bar, earn coins, unlock weapons. Claude throws with fling and tries every weapon kind.',
  },
  idle: {
    label: 'Idle / clicker',
    hint: 'Tap or drop to earn, then buy upgrades. Claude finds where taps earn the most and spends on upgrades. These games are slow: 30 min is best.',
  },
};

// The Play Store genre as a starting point. The person can change it.
// The title first: makeover and mini game apps are often filed under Simulation or Casual on the store.
export function guessType(genre, title = '') {
  if (/makeover|salon|spa\b|asmr|skin ?care|beauty|cleaning|dress ?up/i.test(title)) return 'makeover';
  if (/mini ?games?|\d+ in 1|collection/i.test(title)) return 'minigames';
  if (/\b(idle|clicker|tycoon|incremental)\b|coin ?pusher/i.test(title)) return 'idle';
  if (/\b(kick|buddy|ragdoll|roommate|punch|stress|anti.?stress|beat (him|the|up))\b/i.test(title)) return 'hit';
  if (/\b(driv(e|ing|er)|car|cars|bus|truck|taxi|bike|moto|motorbike|bmx|cycle|parking|tractor|train|vehicle|racing)\b/i.test(title)) return 'driving';
  if (/\b(run|runner|rush|dash|surfers?|endless|racer?)\b/i.test(title)) return 'runner';
  if (/simulation/i.test(genre || '')) return 'simulation';
  return 'levels';
}

export const typeKey = t => (t === 'linear' ? 'levels' : t);

// Shared parts (same in every tool), then each tool's ending.
const RUNNER = `GAME TYPE: runner (the character, car or crowd moves forward by itself; you steer, jump or slide).
You need several seconds per move, and a runner does not wait. Do not react live: learn the game, look ahead, then
run a plan. These rules are for any runner; the numbers in the examples are only examples.

1. Learn it first (about the first minute; write a note for each point):
- Controls: hold and drag (the character follows the finger sideways while it is down), swipes (left, right, up to
  jump, down to slide), or taps. Drag: the character moves by how far the finger moves, not to where it is.
  Calibrate: steer 0.5 0.3 0.6 1.5 freeze, and see how far 0.1 of finger moved it.
- Kind: a) score or crowd runner: gates (+20, x2), crowds, hazards that take only part of your crowd or score;
  mistakes cost a little, so play it properly. b) dodge runner: one hit ends the run; you will die fast, that is fine.
- What each thing on the track does: every gate, hazard, enemy, pickup, ramp or jump you meet, and what it did to you.
- Speed: how many seconds something takes from the top of the screen to the character (count it in the screenshots).
  Things far up move slowly and speed up as they come close.
- Does the layout repeat? Play the same level twice and compare. Level-based runners usually repeat exactly;
  endless runners are new every run.

2. Repeating layout: scout it, then play it from a map. This is REQUIRED on every new level, before you try to win
it: one screenshot shows only a few seconds of track, and reacting screenshot by screenshot is too slow (each look
takes 3 to 6 s while the game runs). A human player learns the level, then plays a plan. Do the same:
- Scout the whole level first (it is fine to die while scouting). Then write the map note, then write the ROUTE: the
  whole level as one steer, leg by leg, from the map (for example "steer 0.5 0.5 0.7 3 0.7 2 0.3 1.5 0.5 3": right for
  the pickups and the first gate, left after the machine, centre past the saw). Each leg says why (collect what,
  dodge what). Prefer routes through rewards, cash, upgrade gates and machines; never through anything that ends
  the run. Then run the ROUTE as one steer.
- If the run dies, fix only the leg where it died (earlier or later, more left or right) and run the whole route
  again. Do not go back to reacting screenshot by screenshot.
- Calibrate before you write the route: how far the character moves for 0.1 of finger, and how many seconds a move
  across the track takes. Start each move that much before the thing it is for.
- scout <seconds> [x] holds one line for that long (Android) and returns "sheet": ONE long picture with a frame about
  every second, numbered with its second, cropped to the track ahead. Read it like a strip of the level.
- Write a map note: second, what, where. For example "4 s: hazards at 0.2 and 0.75; 9 s: gates +6 left, +11 right;
  12 s: jump, then the track narrows to the middle, holes on the right". If the run ended early, scout the rest next
  time from where it ended (start the stretch before it with steer, then scout).
- Then play the level with the map: you know what comes after the edge of the screen. Plan from the map, steer from
  the screenshot. Endless runners: no map; play stretch by stretch.

3. Pause, plan, steer:
- No pause button? freeze takes a screenshot and puts the game in the background, where most games stop. Plan as long
  as you need. The next move reopens the game and runs at once. Check once that it really stayed paused (the next
  screenshot continues from the frozen one); if not, write a note: freeze does not work in this game.
- steer <x> <seconds> <x> <seconds> ... is ONE held press that slides to each x and stays there (steer 0.5 0.5 0.25 2
  0.75 2: centre, left 2 s, right 2 s). End it with freeze (steer 0.5 1 0.7 2 freeze) so the game pauses right after.
  Its "during" screenshots show what happened on the way. Read the shot path from the result, not next_shot.
  Swipe or tap controls: use swipe or tap; after freeze they also run the moment the game reopens.
- Stretches of 1 to 3 seconds, never longer than the part of the track you can see clearly (or know from the map).
  After a jump, ramp, turn or gate row, and where the track narrows, has holes or goes out of view: 1 second at most,
  then look again, unless the map says what comes.
- Best move and worst move, on EVERY frozen screenshot: write the 2 or 3 routes you can take (left, middle, right, and
  what each passes) with the number each ends with (your crowd, score or lives), and steer the best. Example:
  crowd 24, enemy crowd 13, then gates +6 / +11, then x2 / +30: 24 - 13 = 11; +11 and +30 = 52 (best), +6 and x2 = 34
  (worst). A multiplier beats an adder only when the crowd is big enough (x2 beats +30 above 30). Holes, edges, saws,
  minus or divide gates and anything that ends the run are the worst case. When two hazards are closer than you are
  wide, take the route that loses the least; do not chase a perfect run.
- Timing: a hazard just above the character still needs about half a second to pass. Dodge after it passes, not
  before. Slide away and back in one steer (steer 0.5 0.3 0.3 0.6 0.45 0.6 freeze: hold, left, back a bit).
- Read where the character or crowd really is on each screenshot before you plan. Fights, walls and slopes push it.
- A big crowd is wider than a narrow path: keep it on the widest part and accept losing a few at the sides.

4. `;
const RUNNER_END = {
  qa: `After every run, and what to test:
- Tally: distance or score, crowd at the finish, coins collected in the run, coins added after it, best score.
  Bonus stages after the finish (fill a picture, kick a ball, hit a multiplier) are part of the level: play them
  (scrub or tap) and tally what they give.
- Dodge runners: do not chase long runs. Use the many quick deaths to test the fail screen, revive (by coins and by
  ad, more than once), retry, best score kept, and coins counted right. Test everything else on the menus.
- Power-ups you cannot reach in a run: buy or equip one in the shop before a run, check it is active at the start and
  lasts as long as it says.
- What you cannot reach (distance missions, late stages, pickups that come late) gets nottested with the reason, for
  example "needs reflexes, runs ended at about 150 m". Never mark it pass.
- Take the worst case on purpose once (kind 3, edges): a minus or divide gate bigger than your crowd must end the
  run or leave 0, never a negative or wrong count; an enemy crowd bigger than yours must end the run.
- Same level twice: the layout and the numbers on the gates should match (a level that changes is a note, not a bug,
  unless the game says it is fixed).
- Runner checks from the 6 kinds: input during the countdown, fail screen and revive ad does nothing; Restart
  resets distance, coins and power-ups; the character faces and leans the way it goes; the HUD stays readable at
  big numbers.

`,
  probe: `What to write down (this is the level design):
- The map note of each level you scouted: second, what, where. Plus every gate, obstacle, enemy and pickup with what
  it does, and the track layout (narrow parts, jumps, holes).
- After every run: distance or score, crowd at the finish, coins in the run, coins added after it, best score.
  Bonus stages after the finish (fill a picture, kick a ball, hit a multiplier) are part of the level: play them
  (scrub or tap) and note what they give.
- Dodge runners: do not chase long runs. Use the quick deaths to learn the fail screen, revive (coins and ad), retry,
  and the menus, upgrades and shop.
- What you cannot reach (late stages, pickups that come late) gets a note with the reason, for example "needs
  reflexes, runs ended at about 150 m".
- MUST COVER here means: a finished run or level (RESULT won), a failed run (RESULT lost), and a retry after it
  (RESULT retry). Running out of crowd or hitting an obstacle is a loss.

`,
  analytics: `Events and ads:
- Finished levels send the level events: in crowd runners, finish levels. Dodge runners: many short runs are fine,
  each one still sends start and fail events.
- Bonus stages after the finish (fill a picture, kick a ball, hit a multiplier) are part of the level: play them to
  the end, the level complete event often comes after them.
- freeze sends the game to the background, which can send its own pause or session events: expected, not a bug.
- Ads: the revive offer on the fail screen is usually the rewarded ad (it has a short countdown: tap it at once);
  interstitials often come after Try Again or a finished level. Upgrades on the home screen send spend events.

`,
};
const HIT = `GAME TYPE: hit / ragdoll (stress relief: hurt a character with your hands, throws and weapons to fill a KO
bar; coins buy more weapons). There is no losing: every level ends with a KO.
- Throwing is the main move: drag ... fling from the character hard into a wall, the ceiling or furniture. A plain
  drag only sets him down and does nothing. Short fast flings (fling 120) into walls hit hardest. Throw from where he
  stands now (look at the screenshot first: he moves around).
- Throw fast: never waituntil or wait after a throw, the next move's screenshot shows the result. Once a throw from a
  spot works, throw in big batches: drag ... fling times=15 throws 15 times as ONE move (up to 20; it stops by itself
  after 2 misses in a row), and the tool finds him again
  before each throw (by the colour under your first point, so start ON his body, not his outline). Look where he is
  before each batch and start there.
- Taps often only make him react, without filling the bar: check the bar before and after, and use what fills it.
- Weapons by kind (the shop shows the kind on each card): Melee (tap him or tap fast with rapid), Throw (an object:
  fling it at him), Guns (hold on him), Spray (hold or scrub over him), Traps (drag it into place, then throw him
  onto it). The equipped weapon has a button on the play screen; it may do nothing until a second weapon is owned.
  When a weapon is new to you, use try on the character to find its input, then learn it.
- Coins come per level`;
// Shooter: learned on Gunship Air Strike (2026-12-03). Claude aimed by swipes from screenshots: each look took 5 to 7 s
// while the view orbits and the enemies walk, so 10 missions ended with no enemy hit and once with the friendly unit
// shot. The shoot command (gd-play-core moves.shoot) aims and fires at about one look a second on its own.
const SHOOTER = `GAME TYPE: shooter (gunship, sniper, turret, bow: a crosshair, a fire button, enemies marked by a colour).
Do not aim with swipes yourself: by the time your move lands (5 to 7 s) the view and the enemies have moved. Use shoot:
the tool looks about once a second, drags the view to put the best target under the crosshair, and fires one round
only when it is on target.

1. Learn the screen once, on the first mission (write it as a learn line):
- The colour that marks enemies (red boxes or outlines are common) and the one that marks friends or things to
  protect (often green). The fire button. The crosshair (usually the centre). The ammo count.
- How aiming works: drag the view (most gunships and snipers) or a joystick. shoot measures how far the view moves
  per drag by itself and reports it.

2. In a mission:
- Wait until enemies are on screen (after "GET READY" or the intro), then: shoot red 25 fire=0.1,0.78 avoid=green
  shots=8 (colour, seconds, fire button, the colour never to shoot near, the most rounds to use).
- Ammo is limited: give shots= a part of what is left, never all of it at once. shoot fires single rounds and stops
  by itself after 2 misses in a row, when the budget is used, or when big text (an end screen) appears.
- Read its report (shots, hits, why it stopped, the view speed) and the screenshot, then shoot again, change the
  colour, or move on (a result screen: continue, collect).
- Explosive rounds: shoot aims at the middle of a group. Enemies attacking the friendly unit come first.
- If shoot finds no marks, the enemies may not be marked by a colour: say so in a note and try the thermal or night
  view if the game has one (it often makes them bright).

`;
// Not in GAME_TYPES yet: QA Autopilot and Game Probe list GAME_TYPES on their pages, and they have no shoot command.
// A tool that has shoot offers the type itself (Analytics Autopilot) and gets these rules from playTypeBlock('shooter').
export const SHOOTER_TYPE = {
  label: 'Shooter',
  hint: 'Gunship, sniper, turret and bow games: enemies marked by a colour, a crosshair, a fire button. Claude picks the target and the tool aims and fires fast.',
};
const SHOOTER_END = {
  qa: `- Each mission end: note the result, the reward, and whether the 2x or video button gives what it promises.
- MUST COVER here means a mission won (its result screen) and one lost.

`,
  probe: `- Each mission end: note the result, the reward, and the buttons offered (2x, video, continue).

`,
  analytics: `- Win at least one mission and lose one (running out of ammo counts): both send the level events.
- The mission end screen usually has a rewarded video (2x or COLLECT): use it for your rewarded ad goal.

`,
};

const HIT_END = {
  qa: ` (write a tally on every level end). Buy the cheapest weapon as soon as you can afford it and
  test it right away: it must hit, show its effect, and fill the bar. Check the price was taken exactly.
- On the level end: note the reward, the 2x Claim (a rewarded ad: it must give double) and No thanks.
- Watch the character: he must never get stuck in a wall or furniture, fall out of the room, freeze in one pose, or
  disappear. Room damage (cracks, debris) should reset on the next level.
- MUST COVER here means a KO with its Level Complete screen (RESULT won). A level cannot be lost.

`,
  probe: `: note them on every level end. Buy the cheapest weapon as soon as you can afford it and use it
  right away: note how it hits, its effect, and how much of the bar it fills. Note the price and the coins after.
- On the level end: note the reward, the 2x Claim (a rewarded ad: does it give double?) and No thanks.
- Watch the character: note it if he gets stuck in a wall or furniture, falls out of the room, freezes in one pose,
  or disappears, and whether room damage (cracks, debris) resets on the next level.
- MUST COVER here means a KO with its Level Complete screen (RESULT won, with the level). A level cannot be lost.

`,
  analytics: `. Buy the cheapest weapon as soon as you can afford it and use it right away.
- Analytics: a level start when each level begins and a level complete with the KO (finish several levels); the coin
  earn on the Level Complete screen; a weapon unlock or purchase event and the coin spend when you buy one; the
  weapon used or equipped, if the schema has it. The 2x Claim on Level Complete is the rewarded ad: take it once
  (watch to the end, the reward must be double) and No thanks once (miss-out event). Interstitials often come after
  a level ends, and a banner is usually on the play screen.

`,
};

// Driving: cars, buses, bikes, trucks, parking, racing. Learned on a bus and a bike game (Game Probe, 2026-12-03):
// with one finger Claude held the gas, let go, then steered while coasting, and got stuck against walls. The drive
// command holds the gas with one finger while a second one steers (gd-play-core multiTouch).
const DRIVING = `GAME TYPE: driving (car, bus, bike, truck, taxi, train, parking or racing).
You need several seconds per move and the vehicle keeps going, so do not react live: read the road, plan a short leg,
drive it with ONE drive command, read its "during" screenshots, then plan the next leg.

1. Learn the controls first (write a note with where each one is):
- Gas, brake and reverse (often one pedal; hold it at standstill to reverse), steering (a wheel you slide, left and
  right arrows you hold, or tilt), nitro, horn, camera, handbrake, enter or exit vehicle, engine start.
- Find which pedal is the gas: drive 2 s on each and read the speed. Write it down.
- Tilt steering cannot be done here: open Settings or Controls and switch to a wheel or arrows first.
- On foot (open worlds): walk with the joystick to the vehicle with the glow or arrow, then tap the enter button.
- Measure the steering once, early, on open ground: drive 3 s with the right arrow (or wheel slide) held the whole
  time and compare the view before and after. Write a note: how many seconds of steer turn the car a quarter turn
  (often 1.5 to 3 s at low speed). Use that number for every turn after.

2. Before every leg, read the screen:
- The minimap: your arrow shows where you face, the coloured line is the route. Is the next turn left or right, and
  how far? The objective marker, distance and timer.
- The road ahead: walls, cars, kerbs, barriers, cones, the parking box, coins or pickups worth steering through.
- Then pick: how long to hold the gas, and when and how far to steer in that time.
- Every leg that is not on a clear straight road needs a steer part. Point the car at the route first: if the
  minimap line or the objective is to the left or right, or behind, steer toward it on this leg.
- A wall, fence, water or a parked car in the lower half of the view ahead is close: do NOT drive forward into it.
  Turn around first with a three point turn: reverse 2 s with the steer held one way, then forward 2 s with the steer
  held the other way, and repeat until the open road or route is ahead.

3. Drive in planned legs, always with drive (never hold the gas alone and steer later while coasting):
- Straight road: drive <gas> 4 to 8 s with no steer, or a tiny correction.
- A turn: a short leg (2 to 4 s) with the steer held for the whole turn (use the quarter turn time you measured).
  A wheel: slide 0.04 to 0.06 of the screen width for a gentle bend, 0.08 to 0.12 for a sharp corner. Arrows: hold
  the arrow 0.5 s for a small correction, the measured quarter turn time for a corner. A short tap of an arrow barely
  turns the car.
- Slow down before sharp turns, stops and parking: press the brake inside the drive (press <brake> from to) or drive
  only 1 s legs.
- After each drive, read its "during" shots: speed, which way the view turned, how close the wall or kerb is. Correct
  the next leg from what you saw, not from the plan.

4. Stuck: speed 0 while the gas was held, or the view did not change after a drive, means a wall, kerb or car in front.
- Reverse: drive on the reverse or brake pedal 1.5 to 2 s with the wheel turned the OTHER way, then drive forward
  with the steer toward the open road.
- Never repeat the same drive more than twice. Never push the gas into a wall for more than one leg.
- Lost or upside down: use the reset or respawn button if there is one.

5. Missions and levels:
- Read the objective card (reach, park, pick up, deliver, time limit, stars) and write a note.
- Timed missions: plan legs from the minimap, keep the speed up on straight roads, do not explore.
- Parking: approach slowly with 1 s legs and small steers; stop fully inside the box, then wait if it asks.
- Stops and pick ups: stop inside the marker and wait for the passengers or the bar.
- Quests like "drive 5 km" or "reach 200 km/h": a long straight road with long legs.
`;
const DRIVING_END = {
  qa: `
What to test:
- Gas, brake, reverse and steering each work and match their icons; the speed shown matches the movement.
- Crash or out of time: the fail screen, its reason, retry and continue (by coins and by ad), and what a retry resets.
- Mission result: stars, rewards and coins counted right; the next mission unlocks.
- Fuel, damage and timers: drop when they should, and a refill or repair works.
- What you cannot reach (late missions, cars that cost a lot) gets nottested with the reason.

`,
  probe: `
What to write down:
- Every control and where it is, which pedal is the gas, and how the steering feels (how far a slide turns).
- Each mission: objective, timer, stars, route length, what was hard, result and time.
- Vehicle stats, upgrades, prices, fuel and damage rules, rewards per mission.
- MUST COVER here means: a mission or level won (RESULT won), a lost one (crash, out of time or fuel, RESULT lost),
  and a retry after it (RESULT retry).

`,
  analytics: `
Events and ads:
- Finish missions (level start and complete events), lose one (fail event), and retry.
- Visit the garage or shop and buy or upgrade something you can afford with soft currency.

`,
};

// The play instructions for this kind of game, for one tool. opts: { gamesTarget (mini games), perGame (analytics:
// the events every mini game must send) }. '' for a plain level game.
export function playTypeBlock(type, tool = 'qa', { gamesTarget = 5, perGame = [] } = {}) {
  const per = perGame;
  const t = typeKey(type);
  if (t === 'runner') return RUNNER + (RUNNER_END[tool] || RUNNER_END.qa);
  if (t === 'hit') return HIT + (HIT_END[tool] || HIT_END.qa);
  if (t === 'driving') return DRIVING + (DRIVING_END[tool] || DRIVING_END.qa);
  if (t === 'shooter') return SHOOTER + (SHOOTER_END[tool] || SHOOTER_END.qa);
  if (tool === 'analytics') {
    switch (t) {
      case 'minigames': return `GAME TYPE: a collection of mini games. This replaces step 3 below.
Play at least ${gamesTarget} DIFFERENT mini games. The tool checks the events of each game separately${per.length ? `: for every game, ${per.join(', ')} must fire` : ''}.
- Pick each new game from a different tab or category when you can (they often send events through different code).
- For each game: open it, play it until it ends or its goal or bar fills, then leave it with its home or back button.
  Leaving a game is what usually sends its "finished" event. After the first two games, play each one about 30 seconds
  and then leave it, unless it ends sooner: the goal is many different games, not long games.
- Finish at least one game properly (complete it), and leave at least one early.
- Locked games: if a game needs coins, an ad or a purchase to unlock, pick another (use your rewarded ad goal for one of them).
- still_missing lists mini_games: games played so far, the events each one is missing, and how many more to play.
  If a game is missing an event after you left it, write a note with the game name and the missing event, then move on.

`;
      case 'makeover': return `GAME TYPE: makeover (clean, treat and dress up a character, pet, room or place, step by step).
A level is a chain of steps, each with its own tool and usually a progress bar at the top (the tool for this step on
its left, the next one on its right). The game moves to the next step by itself when the bar fills. The level ends
with a result or reward screen: that is when its "finished" event is sent, so finishing levels is the main goal.
Work fast, every step costs time:
- Find the mechanic of the step from the first screenshot (see Mechanics below) and use the matching command.
- Rub steps: one scrub over the WHOLE dirty area plus a margin (for a face: from the forehead to the chin, ear to ear),
  6 seconds. That should finish the step. Do not use hold for rubbing.
- After each command, check the bar. If it barely moved, the tool is probably not picked up or you are rubbing a clean
  part: tap the tool, or move the box to the dirty part.
- If a step has a Skip or a "done" check button once the bar is nearly full, tap it.
- When a step fills, the game moves on by itself within a second or two: take a shot, do not use waituntil.
- Finish a full level first. Then, if there is a choice of character or room, try a different one for the next level.
- Rewarded ads here are often a locked tool, item or character with an ad icon: one of those gets the rewarded ad.

`;
      case 'simulation': return `GAME TYPE: simulation (run a shop, farm, restaurant or city).
Serve customers or collect produce, earn money, buy upgrades and expand. Do the guided tasks first. Visit the
upgrade, staff and expansion screens. Play long enough to level up at least once.

`;
      case 'idle': return `GAME TYPE: idle / clicker (tap or drop to earn, collect, buy upgrades, fill a stage or level bar).
Progress is slow by design, so HOW you tap matters more than how often. In this game a taps command counts as ONE
action, so use taps with all 8 spots freely.
- FIRST, every screenshot: if the screen is dimmed or shows a message with a Continue, OK, Claim or Close button
  (tips like "Collect 300 coins", tutorials, rewards), tap that button before anything else. Taps on a dimmed
  screen do nothing, and the counter there is greyed out, not usable.
- The progress counter (coins, cash, "12/300", a bar) is the only truth. Read it before and after every batch.
- First find WHERE taps or drops give the most progress, then keep doing that. In the first 3 minutes try three
  clearly different spots (for example left, middle and right, or the back and the front edge), one batch each, and
  compare how much the counter rose after a short wait. Write a note with the spot that worked best.
- Coin pushers and drop games: coins dropped at the back pile up and move slowly. Drop where the pushers or the
  slope carry them straight to the exit: near the front edge, above the hole or bin. Not on top of a big pile.
- Spend as soon as you can afford something: upgrades, more drops, faster income, new items. Buying sends the
  upgrade and spend events. Prefer upgrades that raise income or refill speed.
- Collect everything free: gift boxes, chests, daily or offline rewards, floating bonuses (earn events).
- Rewarded offers often pop up by themselves in these games: accept one (watch it to the end) and decline another one (miss-out event).
- Find the counter of drops, taps or energy left (often a number on a coin or a bar near the bottom). Use ALL of it
  before you wait: if it shows 12, send taps with 8 spots and then taps with 4 more. Never wait while it shows any left.
- Wait only when it is empty, and only as long as one refill takes (wait 10, then check the counter). While you wait,
  open the upgrade or shop screen and buy what you can afford. Long waits (wait 30) waste the test.
- Clearing a stage or level is usually what sends the level events, and interstitials often start after stage 2.
  Push the bar to the end, then keep going to the next stage.

`;
      default: return '';
    }
  }
  switch (t) {
    case 'minigames': return `GAME TYPE: a collection of mini games. This replaces step 3 below.
Play at least ${gamesTarget} DIFFERENT mini games, and learn the mechanic of each one.
- Pick each new game from a different tab or category when you can.
- For each game: write a note with its name when you open it, play it until it ends or its goal or bar fills, then
  leave it with its home or back button. After the first two games, play each about 30 seconds and then leave,
  unless it ends sooner: the goal is many different games, not long games.
- Finish at least one game properly, and leave at least one early.
- Locked games: if a game needs coins, an ad or a purchase to unlock, pick another.
- After each game, write a note: its name, the input, the goal, how it ends, and what makes it satisfying.
- MUST COVER here means: one game won and one game lost (RESULT won / RESULT lost, with the game's name).
  Retry and quit are not needed.

`;
    case 'makeover': return `GAME TYPE: makeover (clean, treat and dress up a character, pet, room or place, step by step).
A level is a chain of steps, each with its own tool and usually a progress bar at the top (the tool for this step on
its left, the next one on its right). The game moves to the next step by itself when the bar fills. The level ends
with a result or reward screen: finishing whole levels is the main goal. Work fast, every step costs time:
- Find the mechanic of the step from the first screenshot (see Mechanics below) and use the matching command.
- Rub steps: one scrub over the WHOLE dirty area plus a margin (for a face: forehead to chin, ear to ear), 6 seconds.
  Do not use hold for rubbing.
- After each command, check the bar. If it barely moved, the tool is probably not picked up or you are rubbing a clean
  part: tap the tool, or move the box to the dirty part.
- If a step has a Skip or a done check button once the bar is nearly full, tap it.
- When a step fills, the game moves on by itself within a second or two: take a shot, do not use waituntil.
- Write a note for each step: its tool and the action that worked.
- Finish a full level first. Then, if there is a choice of character or room, try a different one for the next level.
- Rewarded ads here are often a locked tool, item or character with an ad icon.
- MUST COVER here means only a win: a finished level with its result screen (RESULT won). A makeover level usually
  cannot be lost; if a step can fail or time out, write RESULT lost for it.

`;
    case 'simulation': return `GAME TYPE: simulation (run a shop, farm, restaurant or city).
Serve customers or collect produce, earn money, buy upgrades and expand. Do the guided tasks first. Visit the
upgrade, staff and expansion screens. Play long enough to level up at least once. Note the core loop and every
number you see: prices, earnings per customer, upgrade costs, timers.
There are no levels to win or lose, so the MUST COVER list does not apply. If something can fail (a customer leaves,
an order times out), write a RESULT lost note for it.

`;
    case 'idle': return `GAME TYPE: idle / clicker (tap or drop to earn, collect, buy upgrades, fill a stage or level bar).
Progress is slow by design, so HOW you tap matters more than how often. A taps command counts as ONE action in this
game, so use taps with all 8 spots freely.
- FIRST, every screenshot: if the screen is dimmed or shows a message with a Continue, OK, Claim or Close button
  (tips like "Collect 300 coins", tutorials, rewards), tap that button before anything else. Taps on a dimmed
  screen do nothing, and the counter there is greyed out, not usable.
- The progress counter (coins, cash, "12/300", a bar) is the only truth. Read it before and after every batch.
- First find WHERE taps or drops give the most progress, then keep doing that. In the first 3 minutes try three
  clearly different spots (for example left, middle and right, or the back and the front edge), one batch each, and
  compare how much the counter rose after a short wait. Write a note with the spot that worked best.
- Coin pushers and drop games: coins dropped at the back pile up and move slowly. Drop where the pushers or the
  slope carry them straight to the exit: near the front edge, above the hole or bin. Not on top of a big pile.
- Spend as soon as you can afford something: upgrades, more drops, faster income, new items. Prefer upgrades that
  raise income or refill speed.
- Collect everything free: gift boxes, chests, daily or offline rewards, floating bonuses.
- Rewarded offers often pop up by themselves in these games: accept one (watch it to the end) and decline another.
- Find the counter of drops, taps or energy left (often a number on a coin or a bar near the bottom). Use ALL of it
  before you wait: if it shows 12, send taps with 8 spots and then taps with 4 more. Never wait while it shows any left.
- Wait only when it is empty, and only as long as one refill takes (wait 10, then check the counter). While you wait,
  open the upgrade or shop screen and buy what you can afford. Long waits (wait 30) waste the session.
- Clearing a stage or level usually ends with a result screen, and interstitials often start after stage 2.
  Push the bar to the end, then keep going to the next stage.
- MUST COVER here means a cleared stage with its result screen (RESULT won). A stage usually cannot be lost; if
  something can run out or fail, write RESULT lost for it.

`;
    default: return '';
  }
}

// Dev or cheat panels the tester describes in "How to play" (for example "tap the Settings title 9 times fast").
// Use them to play faster, never to skip what is being tested. Learned in GD Analytics Autopilot on an idle coin pusher:
// with only "do not use Level Complete", Claude used the panel's Update Progress button to fill every stage instead.
export function devPanelBlock(howTo) {
  if (!howTo) return '';
  let out = 'Where it says to tap fast, quickly or many times, use rapid on that spot with exactly the count it gives (10 '
    + 'when it gives none): taps left over after a menu opens land on that menu. If nothing opened, try rapid once more '
    + 'with 15, then on the nearby text or title.\n';
  if (/\b(dev|debug|cheat|test)\s*(panel|menu|window|mode)\b/i.test(howTo)) {
    out += 'It mentions a dev or cheat panel. Use it to PLAY FASTER, not to skip play: add coins or currency, buy every '
      + 'upgrade you can, and turn on speed boosts it offers (auto click, game speed, faster machine, 2x). Then complete '
      + 'each level or stage by real play with those boosts on (keep tapping or dropping yourself). Turn boosts on again '
      + 'when they run out. Use ONLY its currency, gem and boost buttons. Never a button that moves progress itself '
      + '(update progress, level complete, skip, unlock, set level), except as a last resort: when less than 5 minutes '
      + 'are left and something still to test is levels away. Write a note each time you use the panel, saying which button.\n';
  }
  return out;
}

export function analyseTypeBlock(type) {
  switch (type) {
    case 'minigames':
      return `
GAME TYPE: a collection of mini games. Also fill "mini_games": one row per mini game seen, in the order played:
"mini_games": [{ "name": "", "category": "tab or category, or -", "input": "tap, drag, scrub...", "goal": "max 12 words",
"how_it_ends": "max 10 words", "satisfying": "max 10 words: the payoff", "played": "e.g. finished, left after 30 s" }]
The levels table can stay empty for a collection; mechanics then lists the rules shared by all games.
`;
    case 'makeover':
      return `
GAME TYPE: makeover. Also fill "steps": one row per step of the first full level, in order:
"steps": [{ "step": "max 5 words, e.g. Wash the face", "tool": "e.g. sponge", "action": "tap | drag | scrub | hold | choose",
"how": "max 12 words: exactly how to do it", "bar": "true if a progress bar fills" }]
Treat each level as one character, pet or room. Say how many steps a level has in build_spec.
In "how", say where the tool acts relative to the finger when its working end is away from it (for example
"gloss tip about 0.1 above the finger"): the notes call this the tip gap. It matters for rebuilding the feel.
`;
    case 'runner':
      return `
GAME TYPE: runner. In mechanics and build_spec, cover the controls (and how far the character moves for a finger move),
the kind (crowd or gate runner, or dodge runner), every gate, obstacle and pickup with what it does, the track
layout (narrow parts, jumps, holes), the finish and any bonus stage, how coins are earned per run, and the upgrades.
`;
    case 'driving':
      return `
GAME TYPE: driving. In mechanics and build_spec, cover the controls (gas, brake and reverse, the steering kind and how
far a slide turns), the vehicle's speed and handling, each mission's objective, timer, stars and route, fail causes
(crash, time, fuel), the garage, upgrades and prices, and rewards per mission.
`;
    case 'hit':
      return `
GAME TYPE: hit / ragdoll. In mechanics and build_spec, cover how damage is dealt (throws, taps, weapons) and what fills
the KO bar, the hits a level needs, the weapon list with kinds and prices, coins per level and the 2x claim, and the
character's reactions and room damage.
`;
    case 'idle':
      return `
GAME TYPE: idle / clicker. In mechanics and build_spec, cover the economy: every currency and how it is earned, the
upgrades with their costs and what each raises (income, refill speed, capacity), the drop or tap limit and its refill
time, the stage or level target (for example 300 coins) and how it grows, boosts and their length, and offline earnings.
`;
    default:
      return '';
  }
}
