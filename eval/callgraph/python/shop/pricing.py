RATE = 0.2


def with_tax(amount):
    return round(amount * (1 + rate()), 2)  # -> shop/pricing.py::rate


def rate():
    return RATE


class Pricer:
    def discount(self, amount):
        return self.floor(amount * 0.9)  # -> shop/pricing.py::Pricer.floor | shop/pricing.py::StrictPricer.floor

    def floor(self, amount):
        return max(0, amount)  # -> external


class StrictPricer(Pricer):
    def floor(self, amount):
        value = super().floor(amount)  # -> shop/pricing.py::Pricer.floor
        return round(value)  # -> external

    def twice(self, amount):
        return self.discount(self.discount(amount))  # -> shop/pricing.py::Pricer.discount
