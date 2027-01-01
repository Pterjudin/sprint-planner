'use server';

import { ownerAction } from '@/server/owner-action';
import { changeTimezone, timezoneInput } from '@/server/settings';

export const saveTimezone = ownerAction('change_timezone', timezoneInput, changeTimezone);
