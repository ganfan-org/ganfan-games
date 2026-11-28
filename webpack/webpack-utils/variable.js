const path = require('path');
const webpackUtils = require('./util');

const NODE_ENV = webpackUtils.getEnv();

// Build output
const DIST_PATH = path.resolve(__dirname, '../../', 'dist');
// Source code
const SRC_PATH = path.resolve(__dirname, '../../', 'src');
// Static files
const PUBLIC_PATH = path.resolve(__dirname, '../../', 'public');
// Project root
const ROOT_PATH = path.resolve(__dirname, '../../');
// Production build
const IS_PRO = NODE_ENV === 'prod';
// Development build
const IS_DEV = NODE_ENV === 'dev';

module.exports = {
  DIST_PATH,
  SRC_PATH,
  PUBLIC_PATH,
  ROOT_PATH,
  IS_PRO,
  IS_DEV,
};
