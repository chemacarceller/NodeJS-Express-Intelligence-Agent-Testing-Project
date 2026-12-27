/**
 * @file mongoToolInstance.js
 * @description Initializes and exports a singleton instance of `mongoTool` configured
 * with the application's Mongoose instance for shared database operations.
 */

const mongoose = require('mongoose');
const { mongoTool } = require('./shared/mongoTool');

// Instantiate the MongoDB helper tool injecting the active Mongoose connection/library
const mongoToolInstance = new mongoTool(mongoose);

/**
 * Shared singleton instance of `mongoTool`.
 * @type {mongoTool}
 */
module.exports = mongoToolInstance;