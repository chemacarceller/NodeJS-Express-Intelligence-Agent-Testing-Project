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