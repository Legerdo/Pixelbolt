# 0.23.0

Build a whole project's art from one manifest, get the skill from the same server that gives the tools, and trust what the docs and the errors say: every documented command and MCP call is now run in CI, a command that fails leaves your files as they were, and a mistyped option is refused instead of ignored.

- **Project builds:** `pixelbolt build --init` in a folder of recipes and sources writes `pixelbolt.build.json`; choose sheet, bundle, still PNG or GIF outputs in it, and `pixelbolt build` rebuilds only what changed and records the hashes in `pixelbolt.build.lock.json`. `pixelbolt build --check` reports stale or missing outputs in CI and changes nothing. [Build guide](https://github.com/skulitom/Pixelbolt/blob/main/docs/game-integration.md#build-every-asset-from-a-manifest)
- **The skill over MCP:** `pixelbolt mcp` hands the pixel art skill to clients that support MCP's Skills extension (2026-07-28), so one server gives an agent the tools and the skill. `--no-skill` turns it off; the plugins pass it because they already carry the skill.
- **Documented calls run as written:** the commands and MCP calls in the README, the guides, the public index, the help topics and the skill are run by a CI check, and what it found is fixed: walkthroughs that opened a file they had not made, examples missing an input or an output folder, and replies described as fuller than they are.
- **A failed command leaves your files alone:** a failed `patch --force`, a failed forced sequence, scene or sprite bundle, a build that cannot save its lockfile and a failed skill update all restore what was there. Over MCP, a cancelled, timed-out or out-of-space render removes its partial export, and a lost worker no longer takes the server down. CI checks the error reply and the whole output folder for 194 failure cases across every CLI command and MCP tool.
- **Errors that say what to do:** unknown options, missing values, missing inputs, blocked outputs, malformed edit lists and unknown MCP tools name the thing at fault and the next step. `pixelbolt version` and `pixelbolt --version` print the version.
- **MCP:** clients on 2025-03-26 can send batches; a malformed `params`, a fractional request id and bad client information at initialization get precise errors; a cold preset listing that reaches the tool deadline returns the whole catalog with what it has measured.
- **Imports keep more:** importing a Pixelbolt sheet and atlas keeps attachment points, tile properties, collision polygons, directional headings and a pivot outside the frame, and a set of stills stays a set of stills.
- **Speed and size:** frames and scenes that start from a background colour fill about nine times faster, and a 1080p sequence of a small sprite on a background takes about a third of the time. PNGs and APNG frames with runs of identical rows can use PNG's Up filter. The pixels are the same.
- **Studio:** it opens the recipe and restores a draft before loading thumbnails, stops playback for a recipe of stills, keeps the last usable project or preset when a load fails, and shows its commands as you type them in the portable folder.
- **Presets:** searching for `torch` or `campfire` says what the small presets lack and names `wall-torch` and `campfire-stones`.

Changed since 0.22.0, check before upgrading:
- Every shipped example, golden hash and the figure baseline is byte for byte what 0.22.0 had: nothing drawn has moved. PNG files can differ in size (the Up filter); their decoded pixels do not.
- Refused now, where 0.22.0 ignored or accepted it: over MCP, text sent for a boolean option, a wrong JSON type anywhere in a tool's options (nested ones and scene and simulation sequences included), `arguments: null` sent explicitly, and `overwrite` on `pixel_render` without `saveAs`; in the CLI, `--force` on `inspect`, `patch`, `presets` and `compile` when they only print, `--list-files` on a single scene image, misspelled options on a scene GIF, an image filename for source JSON on `init` and `presets --out`, and `--help` on an unknown command.
- `pixelbolt validate a.json b.json` sends its whole report to stderr when any file fails; 0.22.0 printed it on stdout. The exit status is unchanged.
- A tile set without named animations no longer gets GIFs when rendered, and trimming one keeps its stills instead of inventing an animation.
- Autotile schemas require the even tile sizes the compiler always required, and the published schemas refuse reserved device names for output files.
- `pixel_render` with `listFiles: true` also lists optional GIFs, numbered sequence frames and the sequence metadata.
- The MCP server declares `resources` to every 2026-07-28 client, as the Skills extension requires; 2025 clients see no change.
- On a filesystem without hard links, a revision is published by renaming a directory. 0.23.0 reads both layouts; after a downgrade, an older version cannot read a revision stored only in the new one.
- `preview` refuses a file that holds `null`, `false`, zero or an empty string; without a file it still opens a blank project.

Known issues:
- A slice sheet (`compile --slices`) leaves out moving parts, animations, facets and paths, and says so: those play from the baked frames.
- A stack on a map's grid (`cell`) is baked about 1.4 times wider than its slices stack at run time, so bake what stands on a map and stack what turns freely.
- On a canvas, a run-time stack turned between quarter turns has soft outer edges below scale 3. At quarter turns it is the baked frame pixel for pixel.
- `compile --slices` is refused when the stack's baked frames would not fit a recipe, though the slices would: give the source a lower `resolution` or one heading for that compile.
- A stack's sockets do not carry one another, a part cannot be hidden for a frame, and facets and paths take no shade from `ramps`. Studio plays parts and animations but does not edit them.
- An iso tilemap with `heights`, or one sorted among the placements, reaches Tiled as tile objects, not a tile layer. The isometric Godot TileSet has plain tiles and no terrains, and `scene.tscn` draws the scene from baked planes, not a `TileMapLayer`.
- A scene placement that moves is placed by pixels, not by cell.
- A forced re-export that drops the normal pass leaves `<name>.canvas.tres`, `<name>.normal.png` and `<name>.normal_y_up.png` in the folder: a TileSet or SpriteFrames saved in Godot may still use them, so delete them by hand if nothing does.
- In Godot's `scene.tscn`, a placement that moves, follows `sequence` cues or changes anchor between frames is drawn as it is at the scene's start; the export warns and names it.
- Pose, bodies, crystal, normals and falling-sand sources keep 256 pixels a side, and fluid and wave sources 128.
- Where an effect is too long for its frame total, following the reply's "own frames" route can end in a second refusal about an emitter's `start`, and its "once the loop has N frames" route in a particle limit.
- Light on a screen-sized effect is slow to compile: 640 × 360 over 256 frames takes about half a minute.
- Hand-drawn recipes have no `shine`, and a fluid one-shot that is cut off is not warned about. The one-shot warning does not see a particle still drawn over a sprite the effect draws.
- In a shell, `pixelbolt help <schema part>` prints indented JSON, so a part that is under 12 KB over MCP can pass that there (`help terrain` is 19 KB).
- A one-row sheet wider than 16,384 pixels (`--columns` with 1024-wide frames) can't be imported again.
- The particle examples in `effects.fx.json` (sparks, dust, leaves, shards) still end with a few pixels on screen.
- Scenes with `breaks`, liquids with bodies stacked in them, the plasma presets' arcs and every falling-sand scene play out differently from 0.16.0: review before re-rendering a piece published from 0.16.0 or earlier.
- A pocket of liquid sealed on every side leaks past the obstacle that shuts it in one frame.
- A liquid emitter at `rate` 1 only dips under a `pulse`; it never passes its steady reach.
- A row of thin pieces standing on the floor (bowling pins) is shoved along by a ball rather than knocked flat; stacks of blocks fall as they should.
- A rope given a `density` far lighter than its load stretches; left without one, it holds.
- Cloth is moved by bodies and obstacles but does not push them, and is drawn at the world's pixels in video.
- `compile --size` keeps a drawing that touches one edge of its canvas on that edge, so the fox gets its margin below.
- Some command-line replies still name the MCP call that fixes a mismatch.
- Thin smoke in falling sand still reads as dark blobs, and compiled falling-sand recipes are large (0.2–2.5 MB).
- With Godot's pixel snapping, a camera between whole pixels can put a parallax plane a pixel from where Pixelbolt draws it.
- Tails of five or more short links can thrash, and a far elbow can snap between frames in walks of 32 or more frames.
- Left-facing jumps, attacks and hurts aren't mirrored.

The full list of changes is in `CHANGELOG.md`.

The bundle keeps its 0.8.0 name, `pixelbolt.mcpb` (checksum `pixelbolt.mcpb.sha256`). The `pixelforge` command still works as an alias.

`pixelbolt.mcpb` contains the local Node.js MCP server, its eight tools, schemas, authoring help and the shipped examples, so every preset compiles from the bundle. The server makes no network requests.

Download `pixelbolt.mcpb` and open it in Claude Desktop, or use Settings -> Extensions -> install from file. Choose a workspace for recipes and generated artwork, then ask the agent to call `pixel_help`. The bundle uses the client's Node.js runtime (20 or newer); it does not include Node.js.

Download `pixelbolt.mcpb.sha256` beside the bundle to check its SHA-256:

```sh
sha256sum --check pixelbolt.mcpb.sha256
gh attestation verify pixelbolt.mcpb --repo skulitom/Pixelbolt --signer-workflow skulitom/Pixelbolt/.github/workflows/release.yml
```

On PowerShell, `(Get-FileHash pixelbolt.mcpb -Algorithm SHA256).Hash` should match the hash in the checksum file.

The GitHub release makes the bundle available immediately. MCP Registry publication is a separate, manually dispatched step after testing; see [Publishing](https://github.com/skulitom/Pixelbolt/blob/main/docs/PUBLISHING.md).
