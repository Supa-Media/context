/** A file of its own because jest cannot run `import()`: a test puts `require` here. */
export const loadNativeCopy = () => import("./nativeCopy");
