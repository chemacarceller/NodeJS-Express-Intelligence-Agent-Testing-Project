const IAgentRepository = require('../repositories/IAgentRepository');
const mongoToolInstance = require('../../config/mongoToolInstance');

class IAgentService { 

    constructor() {
        this.iAgentRepository = new IAgentRepository(mongoToolInstance);
        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.insertConfigEntry = this.insertConfigEntry.bind(this);
    }

    async insertConfigEntry(configData) {

        try {

            if (!configData || Object.keys(configData).length === 0) throw new Error('Config data payload cannot be empty');
            return await this.iAgentRepository.insertConfigEntry(configData);

        } catch (error) {

            throw new Error('Service failure inserting config entry', { cause: error });
        }
    }

    async updateConfigEntry(fields=[] ,values=[], conditionsFields=[], conditionsValues=[]) {

        try {

            return await this.iAgentRepository.updateConfigEntry(fields, values, conditionsFields ,conditionsValues);

        } catch (error) {

            throw new Error('Service failure updating config entry', { cause: error });
        }
    }

    async selectConfigEntry(field, conditionsFields = [], conditionsValues = []) {

        try {

            return await this.iAgentRepository.selectConfigEntry(field, conditionsFields ,conditionsValues);

        } catch (error) {

            throw new Error('Service failure updating config entry', { cause: error });
        }
    }


    async insertDataEntry(configData) {

        try {

            if (!configData || Object.keys(configData).length === 0) throw new Error('Config data payload cannot be empty');
            return await this.iAgentRepository.insertDataEntry(configData);

        } catch (error) {

            throw new Error('Service failure inserting data entry', { cause: error });
        }
    }
};

module.exports = IAgentService;