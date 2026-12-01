// Open the delivered resources with their owning editors. Keep only the resource tree and its
// textures in the engine project so Godot does not import a sequence's individual PNGs as assets.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { findGodot } from './verify-godot.mjs';
import { findTiled } from './verify-tiled.mjs';

export function run(program, args) {
  const child = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  if (child.error) throw child.error;
  const output = child.stdout + child.stderr;
  assert.equal(child.status, 0, program + ' ' + args.join(' ') + '\n' + output.slice(-6000));
  return output;
}

export async function engineInputs(root, folder, files) {
  const resources = [...files.keys()].filter(file => /\.(tres|tscn|tsx|tmx)$/.test(file));
  if (!resources.length) return [];
  for (const [file, data] of files) {
    if (!resources.includes(file) && (!file.endsWith('.png') || /^(frames|animations)\//.test(file))) continue;
    const dest = path.join(root, folder, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, data);
  }
  return resources.map(name => folder + '/' + name);
}

const godotReader = `extends SceneTree
func _initialize():
    var paths = JSON.parse_string(FileAccess.get_file_as_string("res://resources.json"))
    var count = 0
    for relative in paths:
        var item = ResourceLoader.load("res://" + relative)
        if item == null:
            push_error(relative)
            quit(1)
            return
        if item is PackedScene:
            var scene = item.instantiate()
            if scene == null:
                quit(1)
                return
            scene.free()
        elif item is SpriteFrames:
            if item.get_animation_names().is_empty():
                quit(1)
                return
            for anim in item.get_animation_names():
                for i in item.get_frame_count(anim):
                    if item.get_frame_texture(anim, i) == null or item.get_frame_duration(anim, i) <= 0:
                        quit(1)
                        return
        elif item is TileSet:
            if item.get_source_count() < 1:
                quit(1)
                return
        elif item is CanvasTexture:
            if item.diffuse_texture == null or item.normal_texture == null:
                quit(1)
                return
        else:
            push_error(relative + ": unexpected " + item.get_class())
            quit(1)
            return
        count += 1
    print("VERIFIED_RESOURCES ", count)
    quit()
`;

const tiledReader = `const [list, report] = tiled.scriptArguments;
const input = new TextFile(list, TextFile.ReadOnly);
const results = JSON.parse(input.readAll()).map(name => {
  const isSet = name.endsWith('.tsx');
  const resource = isSet ? tiled.tilesetFormat('tsx').read(name) : tiled.mapFormat('tmx').read(name);
  return [name, isSet ? resource.tileCount : resource.layerCount];
});
input.close();
const out = new TextFile(report, TextFile.WriteOnly);
out.write(JSON.stringify(results));
out.commit();
`;

export async function openResources(root, names) {
  const godot = findGodot(), tiled = findTiled();
  assert.ok(godot && tiled, 'Set GODOT and TILED to installed editor executables');
  const godotFiles = names.filter(name => /\.(tres|tscn)$/.test(name));
  await writeFile(path.join(root, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Pixelbolt deliveries"\n');
  await writeFile(path.join(root, 'resources.json'), JSON.stringify(godotFiles));
  await writeFile(path.join(root, 'check.gd'), godotReader);
  for (const args of [['--editor', '--import'], ['--script', 'res://check.gd']]) {
    const output = run(godot, ['--headless', '--path', root, ...args]);
    assert.doesNotMatch(output, /^\s*(?:SCRIPT ERROR|ERROR):/m, output.slice(-4000));
    if (args[0] === '--script') assert.ok(output.split(/\r?\n/).includes('VERIFIED_RESOURCES ' + godotFiles.length), output);
  }
  const tiledFiles = names.filter(name => /\.(tsx|tmx)$/.test(name)).map(name => path.join(root, name));
  if (tiledFiles.length) {
    const script = path.join(root, 'check.js'), input = path.join(root, 'tiles.json'), out = path.join(root, 'read-tiles.json');
    await writeFile(script, tiledReader);
    await writeFile(input, JSON.stringify(tiledFiles));
    run(tiled, ['--evaluate', script, input, out]);
    const got = JSON.parse(await readFile(out, 'utf8'));
    assert.deepEqual(got.map(([name]) => name), tiledFiles);
    for (const [name, count] of got) assert.ok(count > 0, name);
  }
  return { godot: godotFiles.length, tiled: tiledFiles.length };
}
