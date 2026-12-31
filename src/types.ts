export type UserRole = 'admin' | 'accountant' | 'manager' | 'viewer' | 'uploader';

export interface User {
  id: string;
  name: string;
  email?: string;
  username?: string;
  passwordHash?: string;
  role: UserRole;
  isActive: boolean;
  createdAt?: string;
}

export interface BudgetSettings {
  initialBudget: number;
  projectName: string;
  currency: string;
}

export interface CostEstimateItem {
  id: string;
  section: string;
  name: string;
  quantity: number;
  unitPrice: number;
  note?: string;
}

export interface CostEstimate {
  id: string;
  title: string;
  location?: string;
  items: CostEstimateItem[];
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  createdByName?: string;
}

export interface Tranche {
  id: string;
  trancheNumber: number;
  receivedDate: string;
  amount: number;
  documentName: string;
  comment: string;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  description?: string;
  plannedBudget: number;
  isAllowedGrant?: boolean;
  comment?: string;
  createdAt?: string;
}

export type SupplierType = 'company' | 'entrepreneur' | 'individual';

export interface Supplier {
  id: string;
  name: string;
  type: SupplierType;
  taxId: string;
  phone?: string;
  email?: string;
  iban?: string;
  paysVat?: boolean;
  paysIncomeTax?: boolean;
  paysPension?: boolean;
  createdAt?: string;
}

export enum ExpenseStatus {
  Draft = 'Draft',
  Planned = 'Planned',
  ContractSigned = 'Contract Signed',
  WorkInProgress = 'Work in Progress',
  Delivered = 'Delivered',
  DocumentsMissing = 'Documents Missing',
  PaymentPending = 'Payment Pending',
  /** RS.GE-დან შემოსული — ბანკში გადახდა დასაზუსტებელია. */
  PaymentToClarify = 'Payment To Clarify',
  Paid = 'Paid',
  SentToAccountant = 'Sent to Accountant',
  AccountantReview = 'Accountant Review',
  NeedsCorrection = 'Needs Correction',
  ReadyForReporting = 'Ready for Reporting',
  UploadedToRS = 'Uploaded to RS/Grant Portal',
  Completed = 'Completed',
  Approved = 'Approved',
  Rejected = 'Rejected',
  Cancelled = 'Cancelled',
}

export interface Expense {
  id: string;
  title: string;
  description: string;
  categoryId: string;
  supplierId: string;
  category?: string;
  supplier?: string;
  trancheId?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  amountNoVat: number;
  vat: number;
  amountWithVat: number;
  amount?: number;
  date?: string;
  note?: string;
  responsiblePerson: string;
  projectStage: string;
  internalComment?: string;
  auditComment?: string;
  status: ExpenseStatus;
  requiredDocumentTypes?: DocumentType[];
  requiredDocumentLabels?: string[];
  /** 'rs' — ავტომატურად შემოსული RS.GE-დან (scripts/rs-sync). */
  source?: string;
  rsWaybillId?: number;
  createdAt: string;
  createdBy: string;
  createdByName?: string;
  updatedAt: string;
  updatedBy: string;
}

export type PaymentMethod = 'bank' | 'cash' | 'card' | 'pos' | 'other';

export interface Payment {
  id: string;
  expenseId: string;
  paymentDate: string;
  date?: string;
  amount: number;
  paymentMethod: PaymentMethod;
  method?: PaymentMethod;
  payerAccount: string;
  recipientName: string;
  purpose: string;
  bankTxNumber?: string;
  fee: number;
  pensionAmount?: number;
  incomeTaxAmount?: number;
  receiptFile?: string;
  note?: string;
  comment?: string;
  checkedBy?: string;
  status: 'pending' | 'approved' | 'rejected';
  // Accountant declaration mark (RS/tax portal): whether this payment is declared.
  declared?: boolean;
  declaredBy?: string;
  declaredAt?: string;
  source?: string;
  /** ზედნადების თარიღი — სანამ გადახდის თარიღი დაზუსტდება. */
  waybillDate?: string;
  createdAt: string;
}

/** RS.GE-დან ნანახი ზედნადებებისა და ანგარიშ-ფაქტურების ჟურნალი (`rsWaybills`). წერს scripts/rs-sync. */
export interface RsWaybill {
  id: string;
  kind?: 'waybill' | 'invoice';
  number: string;
  sellerTin: string;
  sellerName: string;
  amount: number;
  date: string;
  state: 'imported' | 'linked' | 'review' | 'ignored' | 'cancelled';
  expenseId?: string;
  /** ფაქტურა რამდენიმე ხარჯსაც ფარავს — ID-ები მძიმით. */
  expenseIds?: string;
  candidateExpenseId?: string;
  reason?: 'new' | 'similar' | 'correction';
  /** JSON: საქონელი, დღგ — იხ. fromLedger (scripts/rs-sync/logic.mjs). */
  detail?: string;
  rsStatus?: number;
  /** დადასტურების შემდეგ PDF-ს შემდეგი სინქრონიზაცია ამატებს. */
  needsPdf?: boolean;
  updatedAt?: string;
}

export interface RsSyncState {
  startDate?: string;
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastFound?: number;
  lastInvoices?: number;
  lastQueued?: number;
  /** მიმწოდებლები, რომელთა დოკუმენტები ყოველთვის პირადია — კოდები მძიმით. */
  ignoredTins?: string;
  lastLinked?: number;
}

export type DocumentType =
  | 'invoice'
  | 'waybill'
  | 'tax_doc'
  | 'contract'
  | 'acceptance_act'
  | 'receipt'
  | 'other';

export interface Document {
  id: string;
  expenseId: string;
  docType: DocumentType;
  docNumber: string;
  docDate: string;
  fileName: string;
  fileUrl?: string;
  /** ელექტრონულად ხელმოწერილი ვერსია (signatures.ts). */
  signedUrl?: string;
  signatureRequestId?: string;
  fileSize: string;
  fileType?: string;
  uploadDate: string;
  uploadedBy: string;
  status: 'active' | 'cancelled';
  amount: number;
  comment?: string;
  checksum: string;
  version: number;
}

export interface PayrollOrIndividualService {
  id: string;
  name: string;
  personalId: string;
  workDescription: string;
  contractNumber: string;
  contractDate: string;
  startDate: string;
  endDate: string;
  grossAmount: number;
  netAmount: number;
  taxesAmount: number;
  pensionDeduction: number;
  paymentDate?: string;
  hasAcceptanceAct: boolean;
  hasPaymentDoc: boolean;
  accountantComment?: string;
  createdAt: string;
}

export interface TaxSettings {
  incomeTaxPercent: number;
  pensionEmployeePercent: number;
  pensionEmployerPercent: number;
}

export interface Comment {
  id: string;
  expenseId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface StatusHistory {
  id: string;
  expenseId: string;
  fromStatus: ExpenseStatus;
  toStatus: ExpenseStatus;
  changedBy: string;
  changeDate: string;
  comment?: string;
}

export interface AuditLog {
  id: string;
  userName: string;
  userRole: UserRole;
  action: string;
  details: string;
  timestamp: string;
  ipAddress: string;
  device: string;
}

export interface Notification {
  id: string;
  type: 'warning' | 'info' | 'success' | 'error';
  message: string;
  isRead: boolean;
  createdAt: string;
  expenseId?: string;
}

export interface ExportLog {
  id: string;
  reportName: string;
  exportedBy: string;
  timestamp: string;
  format: 'PDF' | 'Excel' | 'CSV' | 'ZIP';
}
