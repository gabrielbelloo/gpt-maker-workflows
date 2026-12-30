-- Reversão da 0010: apaga vínculos, decisões e histórico de identidade. Os contatos não mudam.
DROP TABLE identity_link_changes;
DROP TABLE identity_reviews;
DROP TABLE identity_links;
DROP INDEX contacts_workspace_name_key;
DROP INDEX contacts_workspace_email_key;
DROP INDEX contacts_workspace_phone_key;
DROP INDEX contacts_workspace_phone;
DROP FUNCTION identity_email_key(text);
DROP FUNCTION identity_name_key(text);
DROP FUNCTION identity_phone_key(text);
