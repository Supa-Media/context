/**
 * Whether text as stored is a sealed note's, for an app that must leave one alone. A file of its own, loading nothing
 * else, since what the gateway's saves and queries load asks it.
 */
export { isEncryptedNote as isSealed } from "../encryption/format.js";
