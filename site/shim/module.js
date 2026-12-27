export const createRequire = () => Object.assign(() => ({}), { resolve: (name) => name });
