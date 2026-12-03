class DevicePairing {
  constructor({
    id,
    deviceName,
    pairingStatus = "PENDING",
    pairingToken,
    userId,
    lastSeen = null
  }) {
    this.id = id;
    this.deviceName = deviceName;
    this.pairingStatus = pairingStatus; // PENDING | PAIRED | UNPAIRED
    this.pairingToken = pairingToken;
    this.userId = userId;
    this.lastSeen = lastSeen;
  }
}

module.exports = DevicePairing;
