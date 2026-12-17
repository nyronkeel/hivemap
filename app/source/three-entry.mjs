// Expose only the engine API used by the classic and single-file builds.
export {
  REVISION, WebGLRenderer, Scene, OrthographicCamera, Mesh, RawShaderMaterial, GLSL3,
  Points, InstancedBufferGeometry, InstancedInterleavedBuffer, InstancedBufferAttribute, MaxEquation,
  BufferGeometry, Float32BufferAttribute, BufferAttribute, InterleavedBuffer, InterleavedBufferAttribute,
  DynamicDrawUsage, BackSide, NormalBlending, DoubleSide, NoBlending, CustomBlending, ConstantAlphaFactor, OneMinusConstantAlphaFactor,
  OneFactor, SrcAlphaFactor, OneMinusSrcAlphaFactor, AlwaysDepth, LessDepth
} from 'three';
