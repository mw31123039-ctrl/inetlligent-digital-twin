import type { LoadingManager } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

/**
 * The one place GLTFLoaders are created.
 *
 * Bundled models (public/models) are stored with lossless EXT_meshopt_compression (and the avatar's PNG
 * textures as lossless WebP); see scripts/compress-models.mjs. The Meshopt decoder ships inside three's
 * module as embedded WebAssembly, so no decoder files need to be served.
 *
 * Files the user supplies (a personal body model, a dental scan) are loaded with `{ userFile: true }`:
 * no compression decoder is registered, so those files are handled exactly as before and compressed
 * uploads stay unsupported (see src/avatar/personalModel.ts).
 */
export function createGltfLoader(manager?: LoadingManager, options: { userFile?: boolean } = {}) {
  const loader = new GLTFLoader(manager)
  return options.userFile ? loader : loader.setMeshoptDecoder(MeshoptDecoder)
}
