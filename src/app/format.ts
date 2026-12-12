/** "10 MB", "340 KB", "12 B". Binary units, one decimal at most. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

/** Short names for the summary chips ("Aadhaar 1, Name 2"); anything not listed uses its Settings label. */
const CHIP_LABELS: Record<string, string> = {
  aadhaar: 'Aadhaar',
  pan: 'PAN',
  passport: 'Passport',
  ssn: 'SSN',
  voterId: 'Voter ID',
  drivingLicence: 'Driving licence',
  gstin: 'GSTIN',
  ifsc: 'IFSC',
  bankAccount: 'Bank account',
  card: 'Card',
  phone: 'Phone',
  email: 'Email',
  dob: 'Date of birth',
  name: 'Name',
  address: 'Address',
  qr: 'QR code',
  face: 'Face',
  vehicle_plate: 'Number plate',
  manual: 'Drawn boxes',
  picked: 'Picked text',
};

export function chipLabel(category: string, fallback: string): string {
  return CHIP_LABELS[category] ?? fallback;
}

/** "1 item masked" / "12 items masked" */
export function maskedSummary(total: number): string {
  return total === 1 ? '1 item masked' : `${total} items masked`;
}
