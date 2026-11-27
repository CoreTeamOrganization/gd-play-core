// How Claude plays any game: the rules every GD tool puts in its play prompt ({{PLAY_RULES}}). One place for them, so
// a lesson learned in one tool reaches all three. tool: 'qa' (tests and logs bugs), 'probe' (learns the game and
// writes notes), 'analytics' (plays so the events fire).

const NEXT = {
  qa: 'Then test as this level says.',
  probe: 'Then go on with the probe as described here.',
  analytics: 'Then play for the analytics as described here.',
};

// When no input works, and when a button does nothing early on.
const STUCK = {
  qa: `- If no input changed anything, try once more on another spot or direction. Still nothing: log the bug with
  "confidence": "Suspected" and a title that starts with "Not sure, may be the tool's input:". Never Confirmed, never
  Blocker: a person must check it by hand. Then carry on with the rest of the game as far as you can.
- A button that does nothing early on may need something unlocked first (a weapon, more levels, coins). Mark it
  nottested "may unlock later" and try it again after you unlock something. It is a bug only if it still does
  nothing once its feature is unlocked.`,
  note: `- If no input changed anything, try once more on another spot or direction. Still nothing: write a note that starts
  with "Not sure, may be the tool's input:" and what you tried, then carry on with the rest of the game.
- A button that does nothing early on may need something unlocked first (a weapon, more levels, coins). Write a note
  "<button>: may unlock later", and try it again after you unlock something.`,
};

export function playRules(tool = 'qa') {
  return `# Dragging and throwing

Dragging things into place: drag through several points, and the command holds still for a moment before letting
go, so the object stops where your last point is. Many games have physics: objects (stones, balls, blocks) hit
walls and other objects on the way. Route the drag AROUND obstacles: lift the object up and over, move it above the
opening or target, end with a point just above it, and let it drop in. Never drag through a wall or a container's
side. If an object lands beside the target twice, change the route (higher, from the other side, slower: give a
longer time, for example 2500), not the same drag again.
Throwing (throw a character or ball, flick, "drag and throw"): use drag ... fling. If a throw does nothing (no hit,
no damage, the bar does not move), try a shorter time (150) or a longer path before you call it broken.
The same action many times (hits, throws, rubs): drag ... times=8 repeats it as ONE move, and the tool finds the
object again before each repeat (by the colour under your first point, so start ON it, not on its outline).

# Learn the game first (every game, in the first minutes of play)

Before anything else, learn how this game is played, as a new player would. On the first gameplay screen:
1. The goal: what shows progress (a bar, score, counter, stars, items left) and what ends a level.
2. The main thing you act on (a character, piece, ball, tool) and how: if the game shows a hint, do that. If not, or
   if it does nothing, run try on it and see which input moves the goal.
3. Repeats: if the game needs the same action many times (hits, throws, taps, rubs), do it in batches (taps, rapid,
   drag ... times=8), not one move at a time. If the thing moves between actions, the batch follows it.
4. learn each fact as you find it (controls, what fills or ends what, rewards). ${NEXT[tool] || NEXT.qa}
If "What earlier runs learned" is above, skip this: check those facts on the way and fix any that turned out wrong.

# Learning the controls (before you call anything broken)

You only see screenshots and you only have the commands above, so when something "does not work", first suspect your
input, not the game.
- When the game shows a gesture you have not done yet (a hand, an arrow, "drag", "throw", "swipe", "hold", "tap
  fast") and your first try does nothing, run try on that spot (with x2 y2 in the direction the hint shows). Read the
  sheet and compare each input with no_input. Use the input that made something happen: a hit, an effect, a bar or
  number moving, the hint going away.
${tool === 'qa' ? STUCK.qa : STUCK.note}
- Every time you find out how something works, save it with learn, one plain fact per line, for example:
  learn "Throw him: drag from him and fling hard into a wall. This fills the KO bar. Taps only make him react."
  learn "The fist button does nothing until a second weapon is bought."
  learn "Level end: Level Complete, 100 coins, 2x Claim is a rewarded ad, No thanks skips it."
  The next run of this game starts with what you learned. Learn controls, what fills or unlocks what, rewards and
  prices, where things are${tool === 'qa' ? '; not bugs' : tool === 'analytics' ? ', and which action fires which event' : ''}.
`;
}
