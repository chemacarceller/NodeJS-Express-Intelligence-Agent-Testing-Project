const mongoose = require('mongoose');
const { mongoTool } = require('./shared/mongoTool');
const mongoToolInstance = new mongoTool(mongoose);

module.exports = mongoToolInstance;