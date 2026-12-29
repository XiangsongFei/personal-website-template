-- Disposable database only. Narrow projection of the current cv_recruit data model.
CREATE SCHEMA cv_recruit;
CREATE TABLE cv_recruit.intents(id uuid PRIMARY KEY,org uuid,sender uuid,recipient uuid,rev integer,state text);
CREATE TABLE cv_recruit.jobs(id uuid PRIMARY KEY,org uuid,rev integer);
CREATE TABLE cv_recruit.orgs(id uuid PRIMARY KEY,owner_id uuid,state text,expires timestamptz);
CREATE TABLE cv_recruit.members(id uuid PRIMARY KEY,org uuid,account uuid,access text);
CREATE TABLE cv_recruit.blocked(account uuid,org uuid);
CREATE SCHEMA fixture;
CREATE TABLE fixture.timepoint(t timestamptz);
INSERT INTO fixture.timepoint VALUES ('2030-01-01 UTC');
CREATE FUNCTION fixture.now() RETURNS timestamptz LANGUAGE sql AS $$SELECT t FROM fixture.timepoint$$;
