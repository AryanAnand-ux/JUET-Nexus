export function formatEnrollment(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// Typical format: 24BCS100; allows flexible formats >= 6 chars
export function isValidEnrollment(enrollment: string): boolean {
  return enrollment.length >= 6 && /^[A-Z0-9]+$/.test(enrollment);
}
