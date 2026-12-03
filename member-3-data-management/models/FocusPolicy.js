class FocusPolicy {
  constructor({ id, policyName, description, enabled = true, coveredApps = [] }) {
    this.id = id;
    this.policyName = policyName;
    this.description = description;
    this.enabled = enabled;
    this.coveredApps = coveredApps;
  }
}

module.exports = FocusPolicy;
