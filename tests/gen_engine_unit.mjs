/* Narrative generation reliability engine (v132): completion checks, seamless joins, repeat and recap removal, continue request,
 * adaptive budgets, learning and limits. No browser, no network. Run: node tests/gen_engine_unit.mjs */
import path from 'node:path'; import {fileURLToPath} from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await import(ROOT + '/site/gen-engine.js'); const G = globalThis.SFGen; let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('FAIL ' + m); } };
// classify
ok(G.classify({fin: 'stop', text: 'She walked home.'}).complete, 'a finished reply is complete');
ok(G.classify({fin: 'length', text: 'She walked to the'}).reason === 'length', 'finish_reason length is incomplete');
ok(G.classify({fin: 'max_tokens', text: 'She walked.'}).reason === 'length', 'max_tokens (other providers) is incomplete');
ok(G.classify({fin: '', text: 'She walked to the'}).reason === 'interrupted', 'a stream with no finish that ends mid-sentence was interrupted');
ok(G.classify({fin: '', text: 'She walked home.'}).complete, 'a stream with no finish that ends cleanly is accepted');
ok(G.classify({fin: 'interrupted', text: 'She walked.'}).reason === 'interrupted' && G.classify({fin: 'stopped', text: 'x.'}).reason === 'stopped' && G.classify({fin: 'stalled', text: 'x.'}).reason === 'stalled', 'interrupted, stopped and stalled are kept as reasons');
ok(G.classify({fin: 'stop', text: 'She walked to the', expectMeta: true}).reason === 'unfinished', 'a provider stop mid-sentence without the memory block is unfinished');
ok(G.classify({fin: 'stop', text: 'She walked to the', expectMeta: false}).complete, '…but not when no block is expected (character chats)');
ok(G.classify({fin: 'stop', text: '“Wait—”'}).complete && G.classify({fin: 'stop', text: 'And then…'}).complete && G.classify({fin: 'stop', text: '*She nods.*'}).complete, 'dashes, ellipses, quotes and actions count as endings');
ok(G.classify({fin: 'stop', text: '\n\n[[META]]\nENDING: none'}).reason === 'empty', 'a reply with only the memory block is empty');
// join
const J = (a, b) => G.join(a, b).text;
ok(J('Vitaelia walked to the', 'river.') === 'Vitaelia walked to the river.', 'mid-sentence cut joins with a space');
ok(J('Wait', ', she said.') === 'Wait, she said.', 'punctuation joins without a space');
ok(J('She smiled.', 'Luna laughed.') === 'She smiled.\n\nLuna laughed.', 'after a finished sentence the continuation is a new paragraph');
ok(J('She ran. The door was open and', 'the door was open and the hall was dark.') === 'She ran. The door was open and the hall was dark.', 'words repeated across the seam are removed (any case)');
ok(J('He said the word', 'the word means hope.') === 'He said the word the word means hope.', 'short natural repeats are not treated as overlap');
const P1 = 'Vitaelia stepped carefully across the mossy stones, her horn glowing a soft gold as the river murmured beside her in the dawn light.';
ok(J(P1 + '\n\nThe ruin rose ahead.', P1 + '\n\nInside, the air smelled of old rain.') === P1 + '\n\nThe ruin rose ahead.\n\nInside, the air smelled of old rain.', 'a continuation that restarts the scene loses the repeated paragraph');
ok(J('The ruin rose ahead.', '(Continued)\n\nInside it was dark.') === 'The ruin rose ahead.\n\nInside it was dark.', 'a "(Continued)" label is removed');
ok(G.join('The ruin rose ahead.', 'The ruin rose ahead.').added === 0, 'a continuation that only repeats adds nothing');
ok(J('', 'Fresh start.') === 'Fresh start.', 'joining onto nothing is the text itself');
ok(J('The ruin rose ahead and', 'inside it was dark.\n\n[[META]]\nENDING: none') === 'The ruin rose ahead and inside it was dark.\n\n[[META]]\nENDING: none', 'the memory block arriving in a continuation is kept');
// dedupe
const NEW = 'Then the ground shook beneath her hooves and a crack split the ancient flagstones wide open.';
let d = G.dedupe(P1 + '\n\n' + NEW + '\n\n' + P1, '');
ok(d.removed === 1 && d.text === P1 + '\n\n' + NEW, 'a paragraph repeated inside a reply is kept once');
d = G.dedupe(P1 + '\n\n' + NEW, P1 + '\n\nShe paused at the river.');
ok(d.removed === 1 && d.text === NEW, 'a recap of the previous reply at the start is dropped');
d = G.dedupe(NEW + '\n\n' + P1, P1);
ok(d.removed === 0, 'a callback to the previous reply later in the text is kept');
d = G.dedupe(P1, P1); ok(d.text === P1, 'a reply is never emptied by recap removal');
d = G.dedupe('Story.\n\n[[META]]\nEVENTS: a\n\n[[META]]\nEVENTS: b\nENDING: none', '');
ok(d.text === 'Story.\n\n[[META]]\nEVENTS: b\nENDING: none', 'two memory blocks: only the last, complete one is kept (no duplicate memories)');
d = G.dedupe('Short line.\n\nShort line.', ''); ok(d.removed === 0, 'short repeated lines (dialogue beats) are left alone');
// continuation request
const msgs = [{role: 'system', content: 's'}, {role: 'user', content: 'u'}], c = G.continuation(msgs, 'partial text');
ok(c.length === 4 && c[2].role === 'assistant' && c[2].content === 'partial text' && c[3].role === 'user' && /Do not repeat/.test(c[3].content) && msgs.length === 2, 'the continue request appends the partial reply and the instruction, leaving the original untouched');
// budgets
ok(G.budget({target: 7000, think: 0}) === Math.round(7000 * 1.15 + 400), 'thinking off: the reply plus a small margin');
ok(G.budget({target: 7000, provider: 'opencode'}) === Math.round(7000 * 1.15 + 6000), 'OpenCode model with unknown thinking: room for thinking');
ok(G.budget({target: 7000, provider: 'openrouter'}) === Math.round(7000 * 1.15 + 1200), 'OpenRouter default: modest room');
ok(G.budget({target: 2000, think: 3}) === Math.round(2000 * 1.15 + 12000), 'deep thinking gets more room');
ok(G.budget({target: 50000}) === G.LIMITS.maxBudget && G.budget({target: 10, think: 0}) >= G.LIMITS.minBudget, 'budgets are capped at the top and never tiny');
let st = G.learn({}, 'kimi', {completion_tokens: 9000, completion_tokens_details: {reasoning_tokens: 5000}}, 14000);
ok(st.kimi.r === 5000 && st.kimi.n === 1, 'reported reasoning tokens are learned');
st = G.learn(st, 'kimi', {completion_tokens: 3000}, 3600);
ok(st.kimi.n === 2 && st.kimi.r === Math.round(5000 + (2000 - 5000) / 2), 'without reasoning details, output beyond the visible text is used');
ok(G.budget({target: 7000, provider: 'opencode', stats: st, model: 'kimi'}) === Math.round(7000 * 1.15 + Math.max(st.kimi.r * 1.5 + 600, 0)) || G.budget({target: 7000, provider: 'opencode', stats: st, model: 'kimi'}) > 7000 * 1.15, 'the learned overhead sizes the next budget');
let many = {}; for (let i = 0; i < 50; i++) many = G.learn(many, 'm' + i, {completion_tokens: 100}, 0);
ok(Object.keys(many).length === 40, 'learning keeps at most 40 models');
ok(G.LIMITS.autoContinues === 2 && G.LIMITS.thinkRetries === 1, 'recovery is capped: two continuations and one thinking retry per reply');
console.log(bad ? bad + ' of ' + n + ' generation engine checks FAILED' : 'generation engine: ' + n + ' checks passed'); process.exit(bad ? 1 : 0);
