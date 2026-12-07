"use strict";

(function () {
  let siteConfig;

  function loopback(hostname) {
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  }

  function select(origin) {
    if (!siteConfig) return null;
    const page = new URL(origin);
    if (loopback(page.hostname) && ['http:', 'https:'].includes(page.protocol)) {
      return {
        apiBaseUrl: page.origin,
        formKey: siteConfig.previewFormKey || siteConfig.formKey,
        environment: 'preview',
      };
    }
    if (siteConfig.stagingOrigin && page.origin === siteConfig.stagingOrigin) {
      return { apiBaseUrl: siteConfig.stagingApi, formKey: siteConfig.formKey, environment: 'staging' };
    }
    return siteConfig.productionOrigin && page.origin === siteConfig.productionOrigin
      ? {
        apiBaseUrl: siteConfig.productionApi,
        formKey: siteConfig.formKey,
        environment: 'production',
      } : null;
  }

  function validate(config) {
    const selected = select(window.location.origin);
    if (!selected || !config) throw new Error('configuration_invalid');
    const target = new URL(config.apiBaseUrl);
    // Check the page boundary independently of the declared environment.
    if (loopback(window.location.hostname) && !loopback(target.hostname)) {
      throw new Error('configuration_invalid');
    }
    if (target.origin !== config.apiBaseUrl || target.username || target.password
      || config.apiBaseUrl !== selected.apiBaseUrl || config.formKey !== selected.formKey
      || config.environment !== selected.environment) throw new Error('configuration_invalid');
    return `form:${config.formKey}:v2:${config.environment}:${encodeURIComponent(target.origin)}`;
  }

  function configure(config) {
    if (siteConfig) throw new Error('configuration_invalid');
    siteConfig = Object.freeze({ ...config });
    window.FormConfig = Object.freeze(select(window.location.origin));
  }

  window.FormEnvironment = Object.freeze({ select, validate, configure });
}());
