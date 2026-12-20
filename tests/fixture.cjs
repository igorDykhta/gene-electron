const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");
const { mkdirSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { migrate } = require("../dist-electron/src-electron/migrate");
// Invented examples only. Keep real records out of tests and screenshots.
function fixture() {
  const base = mkdtempSync(join(tmpdir(), "gene-smoke-"));
  const input = join(base, "source.sqlite"),
    root = join(base, "data");
  const db = new DatabaseSync(input);
  db.exec(`
 CREATE TABLE names(name TEXT PRIMARY KEY,canonical TEXT,sex TEXT);
 CREATE TABLE locations(name TEXT PRIMARY KEY,canonical TEXT,location TEXT);
 CREATE TABLE surnames(name TEXT PRIMARY KEY,canonical TEXT);
 CREATE TABLE births(id INTEGER PRIMARY KEY,year INTEGER,recordNo INTEGER,source TEXT,location TEXT,name TEXT,name2 TEXT,type TEXT,fatherName TEXT,fatherSurname TEXT,motherName TEXT,motherSurname TEXT,patrini TEXT,comment TEXT);
 CREATE TABLE marriages(id INTEGER PRIMARY KEY,year INTEGER,recordNo INTEGER,source TEXT,maleName TEXT,maleSurname TEXT,maleAge TEXT,maleFrom TEXT,maleNumMar INTEGER,maleType TEXT,femaleName TEXT,femaleSurname TEXT,femaleAge TEXT,femaleFrom TEXT,femaleNumMar INTEGER,femaleType TEXT,femaleFatherName TEXT,femaleFatherSurname TEXT,witnesses TEXT,comment TEXT);
 CREATE TABLE deaths(id INTEGER PRIMARY KEY,year INTEGER,recordNo INTEGER,name TEXT,surname TEXT,age INTEGER,location TEXT,gravesite TEXT,reason TEXT,mode TEXT,uxorName TEXT,uxorSurname TEXT,leftChildren TEXT,fatherName TEXT,comment TEXT);
 INSERT INTO names VALUES('eva','eva','f'),('ева','eva','f'),('adam','adam','m');
 INSERT INTO locations VALUES('village','village','10.0, 20.0');
 INSERT INTO surnames VALUES('studio','studio'),('студио','studio');
 INSERT INTO births VALUES(1,1901,1,'volume','village','Rosa','Maria','кр.','Adam','Studio','Eva','River','[{"name":"Mira","surname":"Sky","type":"кр.","wifeType":"вдова","wifesHusbandName":"Edgar","location":"Village"}]','Notice');
 INSERT INTO marriages VALUES(1,1900,2,'volume','adam','studio','31','village',1,'кр.','eva','river','29','village',1,'кр.','John','River','кр.|Adam|North,кр.|Lena|East|Village','wdowa (sample text)');
 INSERT INTO marriages SELECT 2,1900,2,source,maleName,maleSurname,maleAge,maleFrom,maleNumMar,maleType,femaleName,femaleSurname,femaleAge,femaleFrom,femaleNumMar,femaleType,'Oscar','Other',witnesses,comment FROM marriages WHERE id=1;
 INSERT INTO deaths VALUES(1,1906,9,'Adam','Studio',53,'village',NULL,'illness','uxor','Eva','River','Rosa,Sol','Kamil','Test note: actual death year 1904');
 `);
  db.close();
  const report = migrate(input, root);
  return {
    base,
    input,
    root,
    dir: report.folder,
    report,
    clean: () => rmSync(base, { recursive: true, force: true }),
  };
}
module.exports = { fixture };
