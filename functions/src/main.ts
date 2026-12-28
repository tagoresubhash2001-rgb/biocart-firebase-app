/**
 * Entry point of the backend. Cloud Functions loads this file for every function; the page function is a
 * visitor's first contact with the site, so it loads only its own small file and starts quickly.
 */
if (process.env.FUNCTION_TARGET === 'storefrontPage') {
  module.exports = require('./storefront');
} else {
  module.exports = require('./index');
}
