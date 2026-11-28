/**
 * Resolve the current build mode from NODE_ENV.
 */
function getEnv() {
  return process.env.NODE_ENV || 'dev';
}

module.exports = {
  getEnv,
};
