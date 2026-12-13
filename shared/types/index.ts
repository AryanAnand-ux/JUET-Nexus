/**
 * Shared TypeScript Types and Interfaces
 * Used across frontend and backend
 */

// Student Data
export interface StudentInfo {
  name: string;
  enrollment: string;
  branch: string;
  semester?: string;
}

// Attendance Data
export interface AttendanceRecord {
  subject: string;
  percentage: number;           // Lecture+Tutorial combined %
  lecturePercent: number;       // Lecture only %
  tutorialPercent: number;      // Tutorial only %
  practicalPercent: number;     // Practical %
  classesHeld: number;          // 0 when Campus Portal doesn't provide raw counts
  classesAttended: number;      // 0 when Campus Portal doesn't provide raw counts
  safeBunksLeft: number;        // 0 when raw counts unavailable
  detailLink?: string;          // Link to detailed day-by-day attendance log
}

export interface AttendanceDetailItem {
  date: string;
  status: "Present" | "Absent";
  type: string;                 // e.g., "Lecture", "Tutorial", "Practical"
}

export interface AttendanceDetailsResponse {
  subject: string;
  classesHeld: number;
  classesAttended: number;
  percentage: number;
  logs: AttendanceDetailItem[];
}

// Performance Data
export interface SemesterRecord {
  semester: number;
  sgpa: number;
  cgpa: number;
  credits: number;
  earnedCredits: number;
}

export interface MarksRegistration {
  registrationid: string;
  registrationcode?: string;
  registrationdesc?: string;
}

export interface PerformanceData {
  marksRegistrationId?: string;
  marksSemester?: string;
  marksPartial?: boolean;
  marksFetchedAt?: number;
  currentSgpa: number;
  cgpa: number;
  semesters: SemesterRecord[];
  recentMarks?: Array<{
    subject: string;
    marks: number;
    code?: string;
    event?: string;
    max?: number;
  }>;
}

// Notice Data
export interface NoticeRecord {
  title: string;
  date: string; // Display string from Campus Portal
  link: string;
}

// Registered Courses and Marks
export interface RegisteredCourse {
  code: string;
  title: string;
  type: 'Theory' | 'Practical' | 'Project' | 'Unknown';
  credits: number;
}

export interface MarkComponent {
  name: string;
  obtained: number;
  max: number;
}

export interface DetailedCourseMarks {
  subject: string;
  code: string;
  components: MarkComponent[];
  total: number;
}

// Complete Dashboard Response
export interface DashboardResponse {
  marksRegistrations?: MarksRegistration[];
  student: StudentInfo;
  attendance: AttendanceRecord[];
  performance: PerformanceData;
  notices: NoticeRecord[];
  courses: RegisteredCourse[];        // Added
  detailedMarks: DetailedCourseMarks[]; // Added
}

// Exam Schedule
export interface ExamSemester {
  registrationid: string;
  registrationcode?: string;
  registrationdesc: string;
  /** Raw ERP date bounds, preserved so the newest semester can be resolved. */
  registrationdateto?: string | number;
  registrationdatefrom?: string | number;
}

export interface ExamEvent {
  exameventid: string;
  exameventdesc: string;
}

export interface ExamScheduleItem {
  subject: string;
  datetime: string;       // e.g. "2026-11-10T09:30:00"
  datetimeupto: string;
  roomcode: string;
  seatno: string;
}

export interface ExamScheduleResponse {
  semester: string;
  event: string;
  items: ExamScheduleItem[];
  availableEvents?: ExamEvent[];
  availableSemesters?: ExamSemester[];
  /** ERP registration id for the displayed semester. */
  registrationid?: string;
  /** ERP exam event id for the displayed timetable. */
  exameventid?: string;
}

// Grade Card
export interface GradeSubject {
  subjectdesc: string;
  subjectcode: string;
  grade: string;
  gradepoint: number;
  credits: number;
  status: string;
}

export interface GradeCardResponse {
  semester: string;
  sgpa: number;
  cgpa: number;
  subjects: GradeSubject[];
}

