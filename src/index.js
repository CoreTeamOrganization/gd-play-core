// gd-play-core: how GD tools play games on a phone with Claude. See README.md.
export * as android from './android.js';
export * as shot from './shot.js';
export * as moves from './moves.js';
export * as gametypes from './gametypes.js';
export * as rules from './rules.js';
export * as follow from './follow.js';
export { memoryFor, mergeShipped, exportGames, knownGames, knownGame, updateMemory, bundleOf } from './memory.js';
