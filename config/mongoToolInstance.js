const mongoose = require('mongoose');
const { mongoTool } = require('./shared/mongoTool'); // Ajusta la ruta hacia tu archivo

const mongoToolInstance = new mongoTool(mongoose);

module.exports = mongoToolInstance;