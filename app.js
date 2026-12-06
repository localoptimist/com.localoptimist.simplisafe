'use strict';

const Homey = require('homey');

class SimpliSafeApp extends Homey.App {
  async onInit() {
    this.log('SimpliSafe app started');
  }
}

module.exports = SimpliSafeApp;
