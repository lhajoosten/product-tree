"""Hooks for the backend application."""


def before_request():
    """Hook to run before each request.

    This function is called before processing each incoming request.
    It can be used to perform tasks such as authentication, logging,
    or request modification.

    """
    pass


def after_request():
    """Hook to run after each request.

    This function is called after processing each incoming request.
    It can be used to perform tasks such as logging, response modification,
    or cleanup operations.

    """
    pass
