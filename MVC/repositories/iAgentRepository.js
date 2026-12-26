const { IAgentConfigModel, IAgentDataModel } = require('../models/iAgentModel'); 
const mongoToolInstance = require('../../config/mongoToolInstance');

class IAgentRepository {

    constructor() {

        this.mongoTool = mongoToolInstance;

        this.configModel = IAgentConfigModel;
        this.dataModel = IAgentDataModel;

        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
        this.updateConfigEntry = this.updateConfigEntry.bind(this);
        this.selectOneConfigEntry = this.selectOneConfigEntry.bind(this);
        this.selectAllConfigEntry = this.selectAllConfigEntry.bind(this);
        this.selectOneDataEntry = this.selectOneDataEntry.bind(this);
        this.selectAllDataEntry = this.selectAllDataEntry.bind(this);
    }

    async insertDataEntry(dataEntry) {

        try {
            const dataDocument = new this.dataModel(dataEntry);
            return await this.mongoTool.insert(this.dataModel, dataDocument, [], "id");
        } catch (error) {
            console.error("REAL DETAIL MONGO : ", error);
            throw new Error('Repository error inserting into AI_Data collection', { cause: error });
        }
    }

    async insertConfigEntry(configEntry) {

        try {
            const configDocument = new this.configModel(configEntry);
            return await this.mongoTool.insert(this.configModel, configDocument, [], "id");
        } catch (error) {
            console.error("REAL DETAIL MONGO:", error);
            throw new Error('Repository error inserting into AI_Config collection', { cause: error });
        }  
    }

    async updateConfigEntry(fields, values, conditionsFields=[], conditionsValues=[]) {

        try {
            return await this.mongoTool.where(conditionsFields, conditionsValues).update(this.configModel, fields, values);
        } catch (error) {
            console.error("REAL DETAIL MONGO:", error);
            throw new Error('Repository error updating into AI_Config collection', { cause: error });
        }  
    }

    async selectOneConfigEntry(field, conditionsFields = [], conditionsValues = []) {
    
        try {

            const query = {};
            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.configModel
            .findOne(query)
            .select(isAll ? '' : field)
            .lean();

            return Array.isArray(field) || field === 'all' ? result : result?.[field] ?? null;

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Config collection One method : ${error.message}`);
        }
    }

    async selectAllConfigEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {

        try {

            const query = {};

            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.configModel
                .find(query)
                .select(isAll ? '' : field)
                .sort(sort)
                .lean();

            if (!result.length) return null;

            return Array.isArray(field) || isAll 
                ? result 
                : result.map(item => item[field]);

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Config collection All method : ${error.message}`);
        }
    }

    async selectOneDataEntry(field, conditionsFields = [], conditionsValues = []) {
    
        try {

            const query = {};
            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.dataModel
            .findOne(query)
            .select(isAll ? '' : field)
            .lean();

            return Array.isArray(field) || field === 'all' ? result : result?.[field] ?? null;

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Data collection One method : ${error.message}`);
        }
    }

    async selectAllDataEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {

        try {

            const query = {};

            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            const isAll = field === 'all' || (Array.isArray(field) && field.includes('all'));

            const result = await this.dataModel
                .find(query)
                .select(isAll ? '' : field)
                .sort(sort)
                .lean();

            if (!result.length) return null;

            return Array.isArray(field) || isAll 
                ? result 
                : result.map(item => item[field]);

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Data collection All method : ${error.message}`);
        }
    }
}

module.exports = new IAgentRepository();