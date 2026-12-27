/**
 * @file iAgentRepository.js
 * @description Data access layer (Repository) responsible for executing CRUD operations
 * against the `AI_Config` and `AI_Data` MongoDB collections using Mongoose models and `mongoTool`.
 */

const { IAgentConfigModel, IAgentDataModel } = require('../models/iAgentModel'); 
const mongoToolInstance = require('../../config/mongoToolInstance');

/**
 * Repository class encapsulating database persistence and query logic for
 * AI agent configuration entries (`AI_Config`) and interaction records (`AI_Data`).
 */
class IAgentRepository {

    /**
     * Initializes Mongoose model references, injects the `mongoTool` helper singleton,
     * and binds all repository methods to preserve `this` context.
     */
    constructor() {
        // Inject shared MongoDB helper utility
        this.mongoTool = mongoToolInstance;

        // Assign Mongoose models for configuration and interaction collections
        this.configModel = IAgentConfigModel;
        this.dataModel = IAgentDataModel;

        // Bind methods to ensure consistent `this` context across callbacks
        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
        this.updateConfigEntry = this.updateConfigEntry.bind(this);
        this.selectOneConfigEntry = this.selectOneConfigEntry.bind(this);
        this.selectAllConfigEntry = this.selectAllConfigEntry.bind(this);
        this.selectOneDataEntry = this.selectOneDataEntry.bind(this);
        this.selectAllDataEntry = this.selectAllDataEntry.bind(this);
    }

    /**
     * Inserts a new interaction/message document into the `AI_Data` collection.
     *
     * @async
     * @param {Object} dataEntry - Plain object containing the fields for the new data document.
     * @returns {Promise<Object>} Result of the insertion operation from `mongoTool`.
     * @throws {Error} If document instantiation or database insertion fails.
     */
    async insertDataEntry(dataEntry) {
        try {
            // Instantiate a Mongoose document to apply schema defaults and validation
            const dataDocument = new this.dataModel(dataEntry);

            // Persist the document using mongoTool with auto-increment/custom ID handling
            return await this.mongoTool.insert(this.dataModel, dataDocument, [], "id");
        } catch (error) {
            console.error("REAL DETAIL MONGO : ", error);
            throw new Error('Repository error inserting into AI_Data collection', { cause: error });
        }
    }

    /**
     * Inserts a new session configuration document into the `AI_Config` collection.
     *
     * @async
     * @param {Object} configEntry - Plain object containing the fields for the new configuration document.
     * @returns {Promise<Object>} Result of the insertion operation from `mongoTool`.
     * @throws {Error} If document instantiation or database insertion fails.
     */
    async insertConfigEntry(configEntry) {
        try {
            // Instantiate a Mongoose document to apply schema defaults and validation
            const configDocument = new this.configModel(configEntry);

            // Persist the configuration document via mongoTool
            return await this.mongoTool.insert(this.configModel, configDocument, [], "id");
        } catch (error) {
            console.error("REAL DETAIL MONGO:", error);
            throw new Error('Repository error inserting into AI_Config collection', { cause: error });
        }  
    }

    /**
     * Updates existing records in the `AI_Config` collection matching the given filter criteria.
     *
     * @async
     * @param {string[]} fields - List of document field names to update.
     * @param {Array<*>} values - Corresponding values to assign to `fields`.
     * @param {string[]} [conditionsFields=[]] - Field names used to build the WHERE filter.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @returns {Promise<Object>} Result of the update operation.
     * @throws {Error} If the database update operation fails.
     */
    async updateConfigEntry(fields, values, conditionsFields = [], conditionsValues = []) {
        try {
            // Apply conditional filters and execute update through mongoTool
            return await this.mongoTool
                .where(conditionsFields, conditionsValues)
                .update(this.configModel, fields, values);
        } catch (error) {
            console.error("REAL DETAIL MONGO:", error);
            throw new Error('Repository error updating into AI_Config collection', { cause: error });
        }  
    }

    /**
     * Retrieves a single configuration document or specific field value from `AI_Config`.
     *
     * @async
     * @param {string|string[]} field - Field name(s) to select, or `'all'` to retrieve the entire document.
     * @param {string[]} [conditionsFields=[]] - Field names used to construct the filter query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @returns {Promise<Object|*|null>} The full lean document, the requested single field value, or `null` if not found.
     * @throws {Error} If the database query fails.
     */
    async selectOneConfigEntry(field, conditionsFields = [], conditionsValues = []) {
        try {
            // Build the MongoDB filter object by zipping condition keys and values
            const query = {};
            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            // Determine whether to fetch all fields or project specific ones
            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.configModel
                .findOne(query)
                .select(isAll ? '' : field)
                .lean();

            // Return the full object if multiple/all fields were requested, or unwrap the scalar field
            return Array.isArray(field) || field === 'all' ? result : result?.[field] ?? null;

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Config collection One method : ${error.message}`);
        }
    }

    /**
     * Retrieves all matching configuration documents or projected field values from `AI_Config`.
     *
     * @async
     * @param {string|string[]} field - Field name(s) to select, or `'all'` to retrieve full documents.
     * @param {string[]} [conditionsFields=[]] - Field names used to construct the filter query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @param {Object} [sort={}] - Mongoose sort specification object (e.g., `{ createdAt: -1 }`).
     * @returns {Promise<Array<Object|*>|null>} Array of lean documents or scalar field values, or `null` if empty.
     * @throws {Error} If the database query fails.
     */
    async selectAllConfigEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {
        try {
            // Build the MongoDB filter object from parallel condition arrays
            const query = {};
            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            // Determine whether full documents or specific field projections are requested
            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.configModel
                .find(query)
                .select(isAll ? '' : field)
                .sort(sort)
                .lean();

            // Return null when no matching records are found
            if (!result.length) return null;

            // Return array of objects for multi-field/all queries, or map to a flat array of scalar values
            return Array.isArray(field) || isAll 
                ? result 
                : result.map(item => item[field]);

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Config collection All method : ${error.message}`);
        }
    }

    /**
     * Retrieves a single interaction document or specific field value from `AI_Data`.
     *
     * @async
     * @param {string|string[]} field - Field name(s) to select, or `'all'` to retrieve the entire document.
     * @param {string[]} [conditionsFields=[]] - Field names used to construct the filter query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @returns {Promise<Object|*|null>} The full lean document, the requested single field value, or `null` if not found.
     * @throws {Error} If the database query fails.
     */
    async selectOneDataEntry(field, conditionsFields = [], conditionsValues = []) {
        try {
            // Build the MongoDB filter object by zipping condition keys and values
            const query = {};
            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            // Determine whether to fetch all fields or project specific ones
            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.dataModel
                .findOne(query)
                .select(isAll ? '' : field)
                .lean();

            // Return the full object if multiple/all fields were requested, or unwrap the scalar field
            return Array.isArray(field) || field === 'all' ? result : result?.[field] ?? null;

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Data collection One method : ${error.message}`);
        }
    }

    /**
     * Retrieves all matching interaction documents or projected field values from `AI_Data`.
     *
     * @async
     * @param {string|string[]} field - Field name(s) to select, or `'all'` to retrieve full documents.
     * @param {string[]} [conditionsFields=[]] - Field names used to construct the filter query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @param {Object} [sort={}] - Mongoose sort specification object (e.g., `{ createdAt: 1 }`).
     * @returns {Promise<Array<Object|*>|null>} Array of lean documents or scalar field values, or `null` if empty.
     * @throws {Error} If the database query fails.
     */
    async selectAllDataEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {
        try {
            // Build the MongoDB filter object from parallel condition arrays
            const query = {};
            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            // Determine whether full documents or specific field projections are requested
            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.dataModel
                .find(query)
                .select(isAll ? '' : field)
                .sort(sort)
                .lean();

            // Return null when no matching records are found
            if (!result.length) return null;

            // Return array of objects for multi-field/all queries, or map to a flat array of scalar values
            return Array.isArray(field) || isAll 
                ? result 
                : result.map(item => item[field]);

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Data collection All method : ${error.message}`);
        }
    }
}

/**
 * Exported singleton instance of `IAgentRepository`.
 * @type {IAgentRepository}
 */
module.exports = new IAgentRepository();