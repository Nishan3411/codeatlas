from . import gateway

__all__ = ["refund"]


def refund(amount):
    g = gateway.StripeGateway()  # -> shop/payments/gateway.py::StripeGateway
    return g.send(-amount)  # -> shop/payments/gateway.py::StripeGateway.send


def charge(amount):
    return -amount
