// Threshold rules for flagging a health reading as abnormal.
// This is a simple rule-based check for demonstration — it is NOT a
// medical diagnosis, and the frontend/notifications must never claim it is.

function evaluateReading({ blood_pressure, blood_sugar, heart_rate, temperature, spo2 }) {
  const flags = [];

  if (blood_pressure) {
    const parts = String(blood_pressure).trim().split('/');
    if (parts.length === 2) {
      const sys = Number(parts[0]);
      const dia = Number(parts[1]);
      if (Number.isFinite(sys) && Number.isFinite(dia)) {
        if (sys >= 180 || dia >= 110) flags.push({ field: 'Blood Pressure', value: blood_pressure, severity: 'HIGH' });
        else if (sys >= 140 || dia >= 90 || sys < 90 || dia < 60) flags.push({ field: 'Blood Pressure', value: blood_pressure, severity: 'MEDIUM' });
      }
    }
  }
  if (heart_rate != null && heart_rate !== '') {
    const n = Number(heart_rate);
    if (n > 130 || n < 45) flags.push({ field: 'Heart Rate', value: n, severity: 'HIGH' });
    else if (n > 100 || n < 55) flags.push({ field: 'Heart Rate', value: n, severity: 'MEDIUM' });
  }
  if (temperature != null && temperature !== '') {
    const n = Number(temperature);
    if (n >= 103) flags.push({ field: 'Temperature', value: n, severity: 'HIGH' });
    else if (n >= 100.4 || n < 95) flags.push({ field: 'Temperature', value: n, severity: 'MEDIUM' });
  }
  if (blood_sugar != null && blood_sugar !== '') {
    const n = Number(blood_sugar);
    if (n >= 300 || n < 50) flags.push({ field: 'Blood Sugar', value: n, severity: 'HIGH' });
    else if (n >= 180 || n < 70) flags.push({ field: 'Blood Sugar', value: n, severity: 'MEDIUM' });
  }
  if (spo2 != null && spo2 !== '') {
    const n = Number(spo2);
    if (n < 88) flags.push({ field: 'SpO2', value: n, severity: 'HIGH' });
    else if (n < 94) flags.push({ field: 'SpO2', value: n, severity: 'MEDIUM' });
  }
  return flags;
}

module.exports = { evaluateReading };
