/**
 * Rough distances from the place the built-in schedule belongs to, so that a doctor's offices can be listed nearest first
 * without asking any map service. Straight-line whole miles to the middle of each ZIP code within 45 miles.
 */
import { atHome } from "./calendar.js";

const ZIPS = {
  2: "32701 32715 32716 32750 32752 32791",
  3: "32714 32718 32719 32730",
  4: "32707 32751 32779",
  5: "32746 32799",
  6: "32708 32733 32789 32794 32795 32810",
  7: "32790 32793",
  8: "32704 32712 32792 32804",
  9: "32703 32710 32773 32808 32814",
  10: "32747 32762 32765 32768 32772 32801 32803 32818",
  11: "32771 32776 32802 32807 32817 32853 32854 32855 32856 32857 32858 32859 32860 32861 32862 32867 32868 32869 32872 32877 32878 32885 32886 32887 32891 32896 32897 32898",
  12: "32805 32816",
  13: "32713 32798 32806 32811 32835 34761",
  14: "32753 32812 32826 32839 34734",
  15: "32725 32822 32825",
  16: "32728 32739 32757 32777 32809 32890 34777 34778",
  17: "32732 32828",
  18: "32736 32745 32756 32763 32766 32774 32819 32829 34760 34786",
  19: "32738 32820 32893",
  20: "32720 34729 34740 34756",
  21: "32706 32824 32827 32831 32836 32837 34705",
  22: "32726 32727 32744 32764 32778 32821 34787",
  23: "32767 32784 34715",
  24: "32721 32723 32830 32832 32833 34755",
  25: "34743",
  26: "32735 32754 34711 34712 34713 34737",
  27: "34741 34797",
  28: "32168 32702 32709 32722 34742 34744 34745",
  29: "32724 32834 34788",
  30: "32796 34747 34748",
  31: "32775 33848 34746 34770",
  32: "33896 34714 34736 34749 34753 34762 34769 34789",
  33: "32124 32130 32141 32759 32780",
  34: "32105 32128 32132 33858 34731 34758 34771",
  35: "32102 32781 32782 32783 33897",
  36: "32159 32170",
  37: "32158 32169 32180 32927",
  38: "32119 32127 32129 32163 32195 33514 33836 33837 34772",
  39: "32133 32183 32926",
  40: "32114 32815 33585",
  41: "32162 32959 33868",
  42: "32115 32116 32117 32118 32120 32121 32122 32123 32125 32126 32179 32198 34759 34785",
  43: "32174 33845 34773",
  44: "32111 32922 32923 32924 33521",
  45: "33844",
};
/** For an address without a ZIP code. */
const TOWNS = { "altamonte springs": 3, "longwood": 3, "casselberry": 4, "maitland": 4, "lake mary": 5, "winter springs": 6, "winter park": 7, "apopka": 9, "sanford": 10, "sorrento": 11, "ocoee": 13, "zellwood": 13, "debary": 13, "oviedo": 14, "gotha": 14, "orlando": 15, "mount dora": 16, "deltona": 17, "geneva": 17, "orange city": 18, "windermere": 18, "eustis": 20, "montverde": 20, "astatula": 21, "winter garden": 22, "tavares": 22, "lake helen": 22, "osteen": 22, "umatilla": 23, "paisley": 23, "deland": 25 };
const MILES = new Map(Object.entries(ZIPS).flatMap(([miles, zips]) => zips.split(" ").map((zip) => [zip, Number(miles)])));

/** Miles to an office, 0 for home, and Infinity for one that is farther away or can't be placed. */
export function milesTo(office) {
  if (atHome(office)) return 0;
  const address = office.address || "";
  const zip = address.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1];
  if (zip) return MILES.get(zip) ?? Infinity;
  const line = address.toLowerCase().replace(/[,\s]+(?:fl|florida)\.?\s*$/, "").trim();
  const town = Object.keys(TOWNS).find((name) => line === name || new RegExp(`[\\n,]\\s*${name}$`).test(line));
  return town ? TOWNS[town] : Infinity;
}
/** The usual office stays first. The others go nearest first, and equal ones keep the order they were added in. */
export function officesInOrder([usual, ...others]) {
  const far = new Map(others.map((o) => [o, milesTo(o)]));
  return [usual, ...others.sort((a, b) => (far.get(a) === far.get(b) ? 0 : far.get(a) - far.get(b)))];
}
