const { IAgentConfigModel, IAgentDataModel } = require('../models/IAgentModel'); 

class IAgentRepository {

    constructor(mongoTool) {

        this.mongoTool = mongoTool;

        this.configModel = IAgentConfigModel;
        this.dataModel = IAgentDataModel;

        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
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

    async selectConfigEntry(field, conditionsFields = [], conditionsValues = []) {
    
        try {

            const query = {};
            conditionsFields.forEach((condField, index) => {
                query[condField] = conditionsValues[index];
            });

            const result = await this.configModel.findOne(query).select(field);
        
            return result ? result[field] : null;

        } catch (error) {
            throw new Error(`Repository error selecting from AI_Config collection: ${error.message}`);
        }
    }

    async insertDataEntry(dataEntry) {

        try {
            const dataDocument = new this.dataModel(dataEntry);
            return await this.mongoTool.insert(this.dataModel, dataDocument, [], "id");
        } catch (error) {
            console.error("REAL DETAIL MONGO:", error);
            throw new Error('Repository error inserting into AI_Data collection', { cause: error });
        }
    }
}

module.exports = IAgentRepository;