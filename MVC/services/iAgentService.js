const iAgentRepository = require('../repositories/IAgentRepository');

class IAgentService { 

    constructor() {
        
        this.iAgentRepository = iAgentRepository;

        this.insertConfigEntry = this.insertConfigEntry.bind(this);
        this.insertDataEntry = this.insertDataEntry.bind(this);
        this.updateConfigEntry = this.updateConfigEntry.bind(this);
        this.selectOneConfigEntry = this.selectOneConfigEntry.bind(this);
        this.selectAllConfigEntry = this.selectAllConfigEntry.bind(this);
        this.selectOneDataEntry = this.selectOneDataEntry.bind(this);
        this.selectAllDataEntry = this.selectAllDataEntry.bind(this);
    }

    async insertConfigEntry(configData) {

        try {

            if (!configData || Object.keys(configData).length === 0) throw new Error('Config data payload cannot be empty');
            return await this.iAgentRepository.insertConfigEntry(configData);

        } catch (error) {

            throw new Error('Service failure inserting config entry', { cause: error });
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

    async updateConfigEntry(fields=[] ,values=[], conditionsFields=[], conditionsValues=[]) {

        try {

            return await this.iAgentRepository.updateConfigEntry(fields, values, conditionsFields ,conditionsValues);

        } catch (error) {

            throw new Error('Service failure updating config entry', { cause: error });
        }
    }

    async selectOneConfigEntry(field, conditionsFields = [], conditionsValues = []) {

        try {

            return await this.iAgentRepository.selectOneConfigEntry(field, conditionsFields ,conditionsValues);

        } catch (error) {

            throw new Error('Service failure selecting One config entry', { cause: error });
        }
    }

    async selectAllConfigEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {

        try {

            return await this.iAgentRepository.selectAllConfigEntry(field, conditionsFields ,conditionsValues ,sort);

        } catch (error) {

            throw new Error('Service failure selecting All config entry', { cause: error });
        }
    }

    async selectOneDataEntry(field, conditionsFields = [], conditionsValues = []) {

        try {

            return await this.iAgentRepository.selectOneDataEntry(field, conditionsFields ,conditionsValues);

        } catch (error) {

            throw new Error('Service failure selecting One data entry', { cause: error });
        }
    }

    async selectAllDataEntry(field, conditionsFields = [], conditionsValues = [], sort = {}) {

        try {

            return await this.iAgentRepository.selectAllDataEntry(field, conditionsFields ,conditionsValues ,sort);

        } catch (error) {

            throw new Error('Service failure selecting All data entry', { cause: error });
        }
    }
};

module.exports = new IAgentService();