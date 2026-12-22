// `fsevents` is a native macOS addon. As the preset has it: a watch that never hears anything.
export default { watch: (_dir: string, _heard: unknown) => Promise.resolve(), getInfo: (path: string) => ({ event: "mock", path, type: "file", flags: 0x100000000, changes: { inode: false, finder: false, access: false, xattrs: false } }) };
