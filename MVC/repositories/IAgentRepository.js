const { IAgentConfigModel, IAgentDataModel } = require('../models/IAgentModel'); 

class IAgentRepository {

  constructor(mongoTool) {

    this.mongoTool = mongoTool;

    this.configModel = IAgentConfigModel;
    this.dataModel = IAgentDataModel;

  }

  async insertConfigEntry(configEntry) {
    try {
      return await this.mongoTool.insert(this.configModel, configEntry);
    } catch (error) {
      throw new Error('Repository error inserting into AI_Config collection', { cause: error });
    }
  }

  async insertDataEntry(dataEntry) {
    try {
      return await this.mongoTool.insert(this.dataModel, dataEntry);
    } catch (error) {
      throw new Error('Repository error inserting into AI_Data collection', { cause: error });
    }
  }

}

module.exports = IAgentRepository;