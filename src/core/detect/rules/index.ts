import type { Rule } from './types';
import { aadhaar } from './aadhaar';
import { pan } from './pan';
import { passport } from './passport';
import { ssn } from './ssn';
import { epic } from './epic';
import { drivingLicence } from './drivingLicence';
import { gstin } from './gstin';
import { ifsc } from './ifsc';
import { card } from './card';
import { bankAccount } from './bankAccount';
import { phone } from './phone';
import { email } from './email';
import { dob } from './dob';
import { vehiclePlate } from './vehiclePlate';

export const rules: Rule[] = [aadhaar, pan, passport, ssn, epic, drivingLicence, gstin, ifsc, card, bankAccount, phone, email, dob, vehiclePlate];
export { analyseMrz, findMrz } from './mrz';
export type { Rule, RuleHit, RuleContext, ViewKind } from './types';
