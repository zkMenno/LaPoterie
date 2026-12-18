// draco3dgltf ships without TypeScript types; only the decoder factory is used server-side.
declare module 'draco3dgltf' {
  const draco3d: {
    createDecoderModule(opts?: Record<string, unknown>): Promise<unknown>;
    createEncoderModule(opts?: Record<string, unknown>): Promise<unknown>;
  };
  export default draco3d;
}
