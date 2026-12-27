/**
 * @file iAgentService.js
 * @description Service layer responsible for validating payloads, handling business logic,
 * and wrapping repository-level errors for AI agent configuration and conversation data.
 */

const iAgentRepository = require('../repositories/iAgentRepository');

/**
 * Service class managing operations for AI agent configurations (`AI_Config`)
 * and session interaction data (`AI_Data`).
 */
class IAgentService { 

    /**
     * Initializes the repository dependency and binds all service methods
     * to preserve `this` context when passed as callbacks.
     */
    constructor() {
        // Inject the repository layer instance
        this.iAgentRepository = iAgentRepository;

        // Bind service methods to ensure consistent `this` context across destructured calls
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.updateConfigEntry = this.updateConfigEntry.bind(this);
        this.selectOneConfigEntry = this.selectOneConfigEntry.bind(this);
        this.selectAllConfigEntry = this.selectAllConfigEntry.bind(this);
        this.selectOneDataEntry = this.selectOneDataEntry.bind(this);
        this.selectAllDataEntry = this.selectAllDataEntry.bind(this);
    }

    /**
     * Validates and inserts a new AI agent configuration entry.
     *
     * @async
     * @param {Object} configData - Key-value pairs representing the configuration document to insert.
     * @returns {Promise<Object>} The newly created configuration record.
     * @throws {Error} If `configData` is empty or if the repository insertion fails.
     */
    async insertConfigEntry(configData) {
        try {
            // Ensure the configuration payload is non-null and contains at least one property
            if (!configData || Object.keys(configData).length === 0) {
                throw new Error('Config data payload cannot be empty');
            }

            // Delegate insertion to the repository layer
            return await this.iAgentRepository.insertConfigEntry(configData);
        } catch (error) {
            // Wrap and rethrow the error while preserving the original cause
            throw new Error('Service failure inserting config entry', { cause: error });
        }
    }

    /**
     * Validates and inserts a new AI agent interaction/message data entry.
     *
     * @async
     * @param {Object} configData - Key-value pairs representing the interaction data document to insert.
     * @returns {Promise<Object>} The newly created data record.
     * @throws {Error} If `configData` is empty or if the repository insertion fails.
     */
    async insertDataEntry(configData) {
        try {
            // Ensure the data payload is non-null and contains at least one property
            if (!configData || Object.keys(configData).length === 0) {
                throw new Error('Config data payload cannot be empty');
            }

            // Delegate insertion to the repository layer
            return await this.iAgentRepository.insertDataEntry(configData);
        } catch (error) {
            // Wrap and rethrow the error while preserving the original cause
            throw new Error('Service failure inserting data entry', { cause: error });
        }
    }

    /**
     * Updates existing configuration records matching the specified conditions.
     *
     * @async
     * @param {string[]} [fields=[]] - List of field names to update.
     * @param {Array<*>} [values=[]] - Corresponding new values for the specified fields.
     * @param {string[]} [conditionsFields=[]] - Field names used to filter target records.
     * @param {Array<*>} [conditionsValues=[]] - Values matching `conditionsFields` for filtering.
     * @returns {Promise<Object>} Result of the repository update operation.
     * @throws {Error} If the repository update operation fails.
     */
    async updateConfigEntry(fields = [], values = [], conditionsFields = [], conditionsValues = []) {
        try {
            // Forward field-value pairs and filter criteria to the repository layer
            return await this.iAgentRepository.updateConfigEntry(fields, values, conditionsFields, conditionsValues);
        } catch (error) {
            // Wrap and rethrow the error while preserving the original cause
            throw new Error('Service failure updating config entry', { cause: error });
        }
    }

    /**
     * Retrieves a single configuration record matching the provided filter conditions.
     *
     * @async
     * @param {string|string[]} field - Specific field(s) to project, or `'all'` for the full document.
     * @param {string[]} [conditionsFields=[]] - Field names used to filter the query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @returns {Promise<Object|null>} The matching configuration record, or `null` if not found.
     * @throws {Error} If the repository query fails.
     */
    async selectOneConfigEntry(field, conditionsFields = [], conditionsValues = []) {
        try {
            // Query a single configuration entry via the repository layer
            return await this.iAgentRepository.selectOneConfigEntry(field, conditionsFields, conditionsValues);
        } catch (error) {
            // Wrap and rethrow the error while preserving the original cause
            throw new Error('Service failure selecting One config entry', { cause: error });
        }
    }

    /**
     * Retrieves all configuration records matching the provided filter conditions and sort order.
     *
     * @async
     * @param {string|string[]} field - Specific field(s) to project, or `'all'` for full documents.
     * @param {string[]} [conditionsFields=[]] - Field names used to filter the query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @param {Object} [sort={}] - Sorting criteria object (e.g., `{ createdAt: -1 }`).
     * @returns {Promise<Object[]>} Array of matching configuration records.
     * @throws {Error} If the repository query fails.
     */
    async selectAllConfigEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {
        try {
            // Query all matching configuration entries via the repository layer
            return await this.iAgentRepository.selectAllConfigEntry(field, conditionsFields, conditionsValues, sort);
        } catch (error) {
            // Wrap and rethrow the error while preserving the original cause
            throw new Error('Service failure selecting All config entry', { cause: error });
        }
    }

    /**
     * Retrieves a single interaction data record matching the provided filter conditions.
     *
     * @async
     * @param {string|string[]} field - Specific field(s) to project, or `'all'` for the full document.
     * @param {string[]} [conditionsFields=[]] - Field names used to filter the query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @returns {Promise<Object|null>} The matching data record, or `null` if not found.
     * @throws {Error} If the repository query fails.
     */
    async selectOneDataEntry(field, conditionsFields = [], conditionsValues = []) {
        try {
            // Query a single data entry via the repository layer
            return await this.iAgentRepository.selectOneDataEntry(field, conditionsFields, conditionsValues);
        } catch (error) {
            // Wrap and rethrow the error while preserving the original cause
            throw new Error('Service failure selecting One data entry', { cause: error });
        }
    }

    /**
     * Retrieves all interaction data records matching the provided filter conditions and sort order.
     *
     * @async
     * @param {string|string[]} field - Specific field(s) to project, or `'all'` for full documents.
     * @param {string[]} [conditionsFields=[]] - Field names used to filter the query.
     * @param {Array<*>} [conditionsValues=[]] - Values corresponding to `conditionsFields`.
     * @param {Object} [sort={}] - Sorting criteria object (e.g., `{ createdAt: 1 }`).
     * @returns {Promise<Object[]>} Array of matching data records.
     * @throws {Error} If the repository query fails.
     */
    async selectAllDataEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {
        try {
            // Query all matching data entries via the repository layer
            return await this.iAgentRepository.selectAllDataEntry(field, conditionsFields, conditionsValues, sort);
        } catch (error) {
            // Wrap and rethrow the error while preserving the original cause
            throw new Error('Service failure selecting All data entry', { cause: error });
        }
    }
}

/**
 * Exported singleton instance of `IAgentService`.
 * @type {IAgentService}
 */
module.exports = new IAgentService();