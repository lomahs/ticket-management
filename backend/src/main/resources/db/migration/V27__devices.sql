-- The Devices area: its customisable lists, the devices, and the borrowing of a device by another project.
CREATE TABLE device_type (
    id   INTEGER PRIMARY KEY,
    name VARCHAR NOT NULL UNIQUE,
    kind VARCHAR NOT NULL -- ios / printer / other: which fields a device of this type has
);

CREATE TABLE paper_size (
    id   INTEGER PRIMARY KEY,
    name VARCHAR NOT NULL UNIQUE
);

-- the hand-entered project list (a project is also any anken)
CREATE TABLE device_project (
    id   INTEGER PRIMARY KEY,
    name VARCHAR NOT NULL UNIQUE
);

CREATE TABLE device (
    id                     INTEGER PRIMARY KEY,
    asset_code             VARCHAR NOT NULL UNIQUE,
    name                   VARCHAR NOT NULL,
    type_id                INTEGER NOT NULL REFERENCES device_type (id),
    brand                  VARCHAR NOT NULL DEFAULT '',
    ios_version            VARCHAR,
    other_info             VARCHAR NOT NULL DEFAULT '',
    source                 VARCHAR NOT NULL, -- admin / customer
    imported_on            VARCHAR NOT NULL,
    expires_on             VARCHAR,
    responsible_epic       VARCHAR,
    responsible_project_id INTEGER REFERENCES device_project (id),
    using_project_id       INTEGER NOT NULL REFERENCES device_project (id),
    using_member_id        VARCHAR REFERENCES members (id) ON DELETE SET NULL,
    hidden                 INTEGER NOT NULL DEFAULT 0,
    updated_by             VARCHAR NOT NULL,
    updated_at             VARCHAR NOT NULL,
    CHECK ((responsible_epic IS NULL) <> (responsible_project_id IS NULL))
);

CREATE TABLE device_paper (
    device_id     INTEGER NOT NULL REFERENCES device (id) ON DELETE CASCADE,
    paper_size_id INTEGER NOT NULL REFERENCES paper_size (id),
    PRIMARY KEY (device_id, paper_size_id)
);

CREATE TABLE device_borrowing (
    id             INTEGER PRIMARY KEY,
    device_id      INTEGER NOT NULL REFERENCES device (id),
    borrower_id    VARCHAR NOT NULL REFERENCES members (id),
    project_epic   VARCHAR,
    project_id     INTEGER REFERENCES device_project (id),
    from_at        VARCHAR NOT NULL, -- local date-times of the team, YYYY-MM-DDTHH:mm
    to_at          VARCHAR NOT NULL, -- the expected return
    status         VARCHAR NOT NULL,
    requested_by   VARCHAR NOT NULL,
    requested_at   VARCHAR NOT NULL,
    decided_by     VARCHAR,
    decided_at     VARCHAR,
    handed_over_at VARCHAR,
    returned_at    VARCHAR,
    note           VARCHAR NOT NULL DEFAULT '',
    CHECK ((project_epic IS NULL) <> (project_id IS NULL))
);

CREATE INDEX device_borrowing_device ON device_borrowing (device_id, status);
