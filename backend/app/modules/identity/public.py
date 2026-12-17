"""Account and grant operations available to workspace callers."""

from app.modules.identity.contracts import ROLES as ROLES
from app.modules.identity.contracts import Invitation as Invitation
from app.modules.identity.contracts import Role as Role
from app.modules.identity.contracts import WorkspaceView as WorkspaceView
from app.modules.identity.email_verification import EmailStatus as EmailStatus
from app.modules.identity.email_verification import confirm_email as confirm_email
from app.modules.identity.email_verification import email_status as email_status
from app.modules.identity.email_verification import request_email as request_email
from app.modules.identity.exceptions import AccessRejected as AccessRejected
from app.modules.identity.exceptions import AuthenticationFailed as AuthenticationFailed
from app.modules.identity.exceptions import AuthenticationRateLimited as AuthenticationRateLimited
from app.modules.identity.exceptions import AuthenticationRequired as AuthenticationRequired
from app.modules.identity.exceptions import EmailDeliveryFailed as EmailDeliveryFailed
from app.modules.identity.exceptions import EmailUnavailable as EmailUnavailable
from app.modules.identity.exceptions import (
    FreshAuthenticationRequired as FreshAuthenticationRequired,
)
from app.modules.identity.exceptions import IdentityConflict as IdentityConflict
from app.modules.identity.exceptions import LastOwnerRequired as LastOwnerRequired
from app.modules.identity.exceptions import PermissionDenied as PermissionDenied
from app.modules.identity.exceptions import RequestOriginRejected as RequestOriginRejected
from app.modules.identity.exceptions import WorkspaceResourceNotFound as WorkspaceResourceNotFound
from app.modules.identity.grants import consume_invitation as consume_invitation
from app.modules.identity.grants import invite as invite
from app.modules.identity.grants import revoke_invitations as revoke_invitations
from app.modules.identity.repositories import account_directory as account_directory
from app.modules.identity.repositories import check_issuer as check_issuer
from app.modules.identity.repositories import rename_current_account as rename_current_account
from app.modules.identity.repositories import require_fresh as require_fresh
from app.modules.identity.repositories import verify_session as verify_session
