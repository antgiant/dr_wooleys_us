/**
 * Lab offices near the place a bus schedule belongs to, by schedule id, nearest first. The app offers to add them.
 * Checked against questdiagnostics.com in December 2026. An area of "none" is one the bus does not go to.
 */
export const LABS = {
  "schedule-default": {
    name: "",
    practice: "Quest Diagnostics",
    specialty: "Lab",
    offices: [
      { id: "quest-longwood", address: "1903 W State Road 434\nLongwood, FL 32750", area: "Longwood", phone: "407-725-1282" },
      { id: "quest-altamonte", address: "745 Orienta Ave, Unit 1051\nAltamonte Springs, FL 32701", area: "Altamonte Springs", phone: "407-265-2712" },
      { id: "quest-heathrow", address: "160 International Pkwy, Suite 100\nLake Mary, FL 32746", area: "Lake Mary", phone: "407-444-2777" },
      { id: "quest-lake-mary", address: "2500 W Lake Mary Blvd, Suite 108\nLake Mary, FL 32746", area: "Lake Mary", phone: "407-321-5382" },
      { id: "quest-casselberry", address: "Inside Walmart\n1239 State Road 436\nCasselberry, FL 32707", area: "none", phone: "407-551-0627" },
    ],
  },
};

const digits = (phone) => String(phone || "").replace(/\D/g, "").slice(-10);

/**
 * The lab record to save, or null when there is nothing to add. Someone may have typed the lab in already, so its
 * record is kept and only the missing offices are added. `labs` marks a record that has had them, so that an office
 * removed on purpose is not offered again.
 */
export function labsToAdd(scheduleId, doctors) {
  const lab = LABS[scheduleId];
  if (!lab) return null;
  const mine = doctors.find((d) => `${d.name} ${d.practice}`.toLowerCase().includes("quest"));
  if (!mine) return { id: `lab-${scheduleId}`, kind: "doctor", ...lab, labs: scheduleId };
  if (mine.labs === scheduleId) return null;
  const have = new Set(mine.offices.map((o) => digits(o.phone)));
  return { ...mine, offices: [...mine.offices, ...lab.offices.filter((o) => !have.has(digits(o.phone)))], labs: scheduleId };
}
