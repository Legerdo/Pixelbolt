// Regenerate the optional first-listing measurements from fresh compiles of every shipped preset.
import { buildPresetFacts } from '../src/presets.js';
import { generatedWriter } from './generated-files.mjs';

const write = await generatedWriter(new URL('../src/', import.meta.url));
const index = await buildPresetFacts();
await write('preset-facts.json', JSON.stringify(index, null, 2) + '\n');
console.log(`Measured ${Object.keys(index.facts).length} presets.`);
